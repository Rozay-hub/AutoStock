const path = require('path');
const fs = require('fs');

module.exports = {
  packagerConfig: {
    name: 'AutoStock',
    asar: false,
    icon: './public/icon',
    afterCopy: [(buildPath, electronVersion, platform, arch, callback) => {
      // In an npm workspace monorepo, dependencies are hoisted to the root
      // node_modules. We need to copy them into the packaged app.
      const rootNodeModules = path.resolve(__dirname, '..', '..', 'node_modules');
      const appNodeModules = path.join(buildPath, 'node_modules');

      // Read the app's package.json to get all production dependencies
      const pkgPath = path.join(buildPath, 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      const deps = Object.keys(pkg.dependencies || {});

      // Ensure node_modules directory exists
      if (!fs.existsSync(appNodeModules)) {
        fs.mkdirSync(appNodeModules, { recursive: true });
      }

      for (const dep of deps) {
        const dest = path.join(appNodeModules, dep);
        if (fs.existsSync(dest)) continue; // Already present

        // Check root hoisted location
        const src = path.join(rootNodeModules, dep);
        if (fs.existsSync(src)) {
          // Resolve symlinks (workspace packages are symlinked)
          const realSrc = fs.realpathSync(src);
          fs.cpSync(realSrc, dest, { recursive: true });
          console.log(`Copied ${dep} into packaged app`);

          // Also copy the dependency's own dependencies (transitive deps)
          const depPkgPath = path.join(realSrc, 'package.json');
          if (fs.existsSync(depPkgPath)) {
            const depPkg = JSON.parse(fs.readFileSync(depPkgPath, 'utf-8'));
            const transitiveDeps = Object.keys(depPkg.dependencies || {});
            for (const tdep of transitiveDeps) {
              const tdest = path.join(appNodeModules, tdep);
              if (fs.existsSync(tdest)) continue;
              const tsrc = path.join(rootNodeModules, tdep);
              if (fs.existsSync(tsrc)) {
                fs.cpSync(fs.realpathSync(tsrc), tdest, { recursive: true });
                console.log(`  Copied transitive dep ${tdep}`);
              }
            }
          }
        }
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
