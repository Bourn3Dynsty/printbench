// Writes designs as a 3MF that Bambu Studio and Orca understand: shapes to add are normal parts and shapes to cut away are
// "negative" parts, which the slicer takes out itself. So holes come out exact, without working on triangles here.
import fs from 'node:fs';
import yazl from 'yazl';

const esc = v => String(v).replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`);
const TYPES = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="png" ContentType="image/png"/></Types>';
const RELS = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';

/** things: [{ name, solids, at: [x, y], set: { slicer setting: value } }]. Each becomes one object on the plate. */
export async function write3mf(to, things, png = null) {
  const objects = [], items = [], config = []; let id = 0;
  for (const t of things) {
    const parts = [], first = t.solids.find(s => s.op === 'add');
    for (const s of [first, ...t.solids.filter(x => x !== first)]) { // the slicer wants a solid part first
      const tri = s.f.flatMap(f => f.slice(2).map((_, i) => `<triangle v1="${f[0]}" v2="${f[i + 1]}" v3="${f[i + 2]}"/>`));
      objects.push(`<object id="${++id}" type="model"><mesh><vertices>${s.v.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${tri.join('')}</triangles></mesh></object>`);
      parts.push({ id, s });
    }
    const whole = ++id, [x, y] = t.at || [0, 0];
    objects.push(`<object id="${whole}" type="model"><components>${parts.map(p => `<component objectid="${p.id}"/>`).join('')}</components></object>`);
    items.push(`<item objectid="${whole}" transform="1 0 0 0 1 0 0 0 1 ${x} ${y} 0" printable="1"/>`);
    config.push(`  <object id="${whole}">\n    <metadata key="name" value="${esc(t.name)}"/>\n    <metadata key="extruder" value="1"/>\n${Object.entries(t.set || {}).map(([k, v]) => `    <metadata key="${k}" value="${esc(v)}"/>\n`).join('')}${parts.map(p => `    <part id="${p.id}" subtype="${p.s.op === 'cut' ? 'negative_part' : 'normal_part'}">\n      <metadata key="name" value="${esc(p.s.name || 'Shape')}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n    </part>\n`).join('')}  </object>\n`);
  }
  const ids = [...items].map(i => /objectid="(\d+)"/.exec(i)[1]);
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">Print Bench</metadata><resources>${objects.join('')}</resources><build>${items.join('')}</build></model>`;
  const settings = `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${config.join('')}  <plate>\n    <metadata key="plater_id" value="1"/>\n    <metadata key="plater_name" value=""/>\n    <metadata key="locked" value="false"/>\n${ids.map((x, k) => `    <model_instance>\n      <metadata key="object_id" value="${x}"/>\n      <metadata key="instance_id" value="0"/>\n      <metadata key="identify_id" value="${1000 + k}"/>\n    </model_instance>\n`).join('')}  </plate>\n</config>\n`;
  const out = new yazl.ZipFile(), done = new Promise((ok, no) => { const w = fs.createWriteStream(to); w.on('close', ok); w.on('error', no); out.outputStream.pipe(w); });
  for (const [n, b] of [['[Content_Types].xml', TYPES], ['_rels/.rels', RELS], ['3D/3dmodel.model', model], ['Metadata/model_settings.config', settings], ...(png ? [['Metadata/plate_1.png', png]] : [])]) out.addBuffer(Buffer.from(b), n);
  out.end(); await done;
}
