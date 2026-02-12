const path = require('path');
const fs = require('fs');

module.exports = {
  packagerConfig: {
    asar: false,
    icon: './public/icon',
    afterCopy: [(buildPath, electronVersion, platform, arch, callback) => {
      // Copy hoisted sql.js from monorepo root into packaged app's node_modules
      const src = path.resolve(__dirname, '..', '..', 'node_modules', 'sql.js');
      const dest = path.join(buildPath, 'node_modules', 'sql.js');
      if (fs.existsSync(src) && !fs.existsSync(dest)) {
        fs.cpSync(src, dest, { recursive: true });
        console.log('Copied sql.js from hoisted node_modules into packaged app');
      }
      callback();
    }],
  },
  rebuildConfig: {},
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: {
        name: 'AutoStock',
        authors: 'AutoStock',
        description: 'AutoStock - Inventory & Sales Management',
        setupExe: 'AutoStock-Setup.exe',
      },
    },
  ],
};
