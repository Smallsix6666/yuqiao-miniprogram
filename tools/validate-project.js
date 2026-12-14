const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const miniRoot = path.join(root, 'miniprogram');
const errors = [];

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name === '.git') return [];
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(target) : [target];
  });
}

const files = walk(root);
for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  const source = fs.readFileSync(file, 'utf8');
  try {
    if (ext === '.js') new vm.Script(source, { filename: file });
    if (ext === '.json') JSON.parse(source);
  } catch (error) {
    errors.push(`${path.relative(root, file)}: ${error.message}`);
  }
}

const allowedTags = new Set(['block', 'button', 'image', 'input', 'picker', 'scroll-view', 'slider', 'switch', 'text', 'textarea', 'view', 'web-view']);
const voidTags = new Set(['image', 'input', 'slider', 'switch']);
for (const file of files.filter(item => item.endsWith('.wxml'))) {
  const source = fs.readFileSync(file, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\{[\s\S]*?\}\}/g, '{{expression}}');
  const stack = [];
  const pattern = /<\/?([A-Za-z][\w-]*)(?:\s[^<>]*?)?\/?>/g;
  let match;
  while ((match = pattern.exec(source))) {
    const token = match[0];
    const tag = match[1];
    if (!allowedTags.has(tag)) errors.push(`${path.relative(root, file)}: unsupported tag <${tag}>`);
    if (token.startsWith('</')) {
      if (voidTags.has(tag)) continue;
      const expected = stack.pop();
      if (expected !== tag) errors.push(`${path.relative(root, file)}: closing </${tag}> does not match <${expected || 'none'}>`);
    } else if (!token.endsWith('/>') && !voidTags.has(tag)) {
      stack.push(tag);
    }
  }
  if (stack.length) errors.push(`${path.relative(root, file)}: unclosed <${stack[stack.length - 1]}>`);
}

const appJson = JSON.parse(fs.readFileSync(path.join(miniRoot, 'app.json'), 'utf8'));
for (const route of appJson.pages || []) {
  for (const ext of ['.js', '.wxml']) {
    if (!fs.existsSync(path.join(miniRoot, `${route}${ext}`))) errors.push(`app.json: ${route}${ext} is missing`);
  }
}
for (const item of (appJson.tabBar && appJson.tabBar.list) || []) {
  for (const key of ['iconPath', 'selectedIconPath']) {
    if (item[key] && !fs.existsSync(path.join(miniRoot, item[key]))) errors.push(`app.json: missing ${item[key]}`);
  }
}

for (const file of files.filter(item => /\.(js|wxml|wxss)$/.test(item))) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(/\/images\/[A-Za-z0-9_ .()/-]+\.(?:png|jpe?g|svg)/g)) {
    const imagePath = path.join(miniRoot, match[0].replace(/^\//, ''));
    if (!fs.existsSync(imagePath)) errors.push(`${path.relative(root, file)}: missing ${match[0]}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`Validation passed: ${files.length} files checked.`);
