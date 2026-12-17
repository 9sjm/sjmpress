// Copia ffmpeg/ffprobe do node_modules para ./bin (o app usa de lá).
// Uso: npm run setup   (no Windows copia os .exe; TARGET=win32 força .exe em outro sistema)
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'bin');
fs.mkdirSync(bin, { recursive: true });

const win = (process.env.TARGET || process.platform) === 'win32';
const ext = win ? '.exe' : '';
const ffmpegSrc = path.join(root, 'node_modules', 'ffmpeg-static', 'ffmpeg' + ext);
const ffprobeSrc = path.join(root, 'node_modules', 'ffprobe-static', 'bin', win ? 'win32' : process.platform, 'x64', 'ffprobe' + ext);

for (const [src, name] of [[ffmpegSrc, 'ffmpeg' + ext], [ffprobeSrc, 'ffprobe' + ext]]) {
  if (!fs.existsSync(src)) { console.error('Não encontrei', src, '— rode "npm install" antes.'); process.exit(1); }
  fs.copyFileSync(src, path.join(bin, name));
  console.log('OK', name);
}
