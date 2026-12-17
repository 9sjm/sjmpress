// Gera a pasta do app para Windows (SJMpress-win32-x64) com o SJMpress.exe dentro.
// Funciona em qualquer sistema (Windows, Linux, Mac). Uso: npm run pack
const path = require('path');
const fs = require('fs');
const { packager } = require('@electron/packager');

const root = path.join(__dirname, '..');

async function patchExe(exe, icoPath, version) {
  // Troca o ícone/nome do .exe sem precisar do Wine (usa "resedit")
  let ResEdit;
  try { ResEdit = require('resedit'); } catch { console.log('resedit não instalado — mantendo ícone padrão.'); return; }
  const buf = fs.readFileSync(exe);
  const pe = ResEdit.NtExecutable.from(buf);
  const res = ResEdit.NtExecutableResource.from(pe);

  const ico = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = groups.length ? groups[0].id : 1;
  const lang = groups.length ? groups[0].lang : 1033;
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries, groupId, lang, ico.icons.map((i) => i.data)
  );

  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  if (vi) {
    const strings = { FileDescription: 'SJMpress', ProductName: 'SJMpress', InternalName: 'SJMpress', OriginalFilename: 'SJMpress.exe', LegalCopyright: 'SJMpress' };
    vi.setStringValues({ lang: 1033, codepage: 1200 }, strings);
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(pe);
  fs.writeFileSync(exe, Buffer.from(pe.generate()));
  console.log('Ícone e nome do .exe atualizados.');
}

(async () => {
  const pkg = require(path.join(root, 'package.json'));
  const out = path.join(root, 'release');
  const paths = await packager({
    dir: root,
    out,
    name: 'SJMpress',
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    prune: false,
    asar: true,
    appVersion: pkg.version,
    extraResource: [path.join(root, 'bin')],
    ignore: [
      /^\/node_modules($|\/)/, /^\/release($|\/)/, /^\/scripts($|\/)/, /^\/bin($|\/)/,
      /^\/package-lock\.json$/, /^\/CRIAR-EXE\.bat$/, /^\/README\.md$/, /^\/\.git/, /^\/dev-test/,
    ],
  });
  for (const p of paths) {
    await patchExe(path.join(p, 'SJMpress.exe'), path.join(root, 'assets', 'icon.ico'), pkg.version);
    console.log('Pronto:', p);
  }
})().catch((e) => { console.error(e); process.exit(1); });
