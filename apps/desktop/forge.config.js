const path = require('path');
const fs = require('fs');

module.exports = {
  packagerConfig: {
    name: 'AutoStock',
    // assets/icon.ico on Windows (the exe and taskbar); masters live in /brand
    icon: path.join(__dirname, 'assets', 'icon'),
    asar: false,
    // npm workspaces hoist everything to the root node_modules, which the
    // packager's prune step can't follow (it fails on @autostock/core).
    // Skip pruning and copy the runtime dependency tree ourselves below.
    prune: false,
    ignore: [
      /^\/node_modules($|\/)/,
      /^\/src($|\/)/,
      /^\/electron($|\/)/,
      /^\/preview($|\/)/,
      /^\/out($|\/)/,
      /^\/test-electron\.js$/,
      /^\/tsconfig.*\.json$/,
      /^\/(vite|tailwind|postcss)\.config\.(ts|js)$/,
    ],
    afterCopy: [(buildPath, electronVersion, platform, arch, callback) => {
      try {
        const rootNodeModules = path.resolve(__dirname, '..', '..', 'node_modules');
        const appNodeModules = path.join(buildPath, 'node_modules');
        fs.mkdirSync(appNodeModules, { recursive: true });

        const pkg = JSON.parse(fs.readFileSync(path.join(buildPath, 'package.json'), 'utf-8'));
        const copied = new Set();

        // Copy a package and, recursively, everything it depends on.
        // A dependency nested inside a package's own node_modules travels with it;
        // anything else is taken from the hoisted root node_modules.
        const copyTree = (name, fromDir) => {
          const nested = fromDir ? path.join(fromDir, 'node_modules', name) : null;
          if (nested && fs.existsSync(nested)) return; // shipped inside its parent
          if (copied.has(name)) return;
          const src = path.join(rootNodeModules, name);
          if (!fs.existsSync(src)) {
            throw new Error(`Runtime dependency "${name}" not found in ${rootNodeModules}`);
          }
          const realSrc = fs.realpathSync(src);
          const dest = path.join(appNodeModules, name);
          copied.add(name);
          fs.cpSync(realSrc, dest, { recursive: true, dereference: true });
          const depPkg = JSON.parse(fs.readFileSync(path.join(realSrc, 'package.json'), 'utf-8'));
          for (const child of Object.keys({ ...(depPkg.dependencies || {}), ...(depPkg.optionalDependencies || {}) })) {
            if (child in (depPkg.optionalDependencies || {}) && !fs.existsSync(path.join(rootNodeModules, child))) continue;
            copyTree(child, realSrc);
          }
        };

        for (const dep of Object.keys(pkg.dependencies || {})) copyTree(dep, null);
        console.log(`Copied ${copied.size} runtime packages into the app`);
        callback();
      } catch (err) {
        callback(err);
      }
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
        setupIcon: path.join(__dirname, 'assets', 'icon.ico'),
      },
    },
  ],
};
