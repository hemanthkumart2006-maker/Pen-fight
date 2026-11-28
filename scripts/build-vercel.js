'use strict';

const { copyFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const output = join(root, 'dist');
mkdirSync(output, { recursive: true });
for (const file of ['index.html', 'style.css', 'physics.js', 'game.js', 'online.js']) {
  copyFileSync(join(root, file), join(output, file));
}
