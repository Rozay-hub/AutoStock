const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');
const mobileModules = path.resolve(projectRoot, 'node_modules');
const mobileReact = path.resolve(mobileModules, 'react');

const config = getDefaultConfig(projectRoot);

// Only watch the two shared packages
config.watchFolders = [
  path.resolve(monorepoRoot, 'packages', 'schema'),
  path.resolve(monorepoRoot, 'packages', 'core'),
];

// Resolve from mobile first, fall back to root for hoisted deps
config.resolver.nodeModulesPaths = [
  mobileModules,
  path.resolve(monorepoRoot, 'node_modules'),
];

// Block Metro from crawling other apps
config.resolver.blockList = [
  /apps[\/\\]desktop[\/\\].*/,
  /apps[\/\\]api[\/\\].*/,
  /apps[\/\\]web[\/\\].*/,
];

// Force ALL react imports to mobile's React 19.
// Root has React 18 (desktop/Electron). Metro's default resolver walks up
// from the importing file's directory, so packages in root node_modules
// find root's React 18. Delegating back to the resolver with modified
// nodeModulesPaths doesn't work — Metro ignores the override.
// Returning explicit file paths is the only reliable approach.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'react') {
    return { type: 'sourceFile', filePath: path.resolve(mobileReact, 'index.js') };
  }
  if (moduleName === 'react/jsx-runtime') {
    return { type: 'sourceFile', filePath: path.resolve(mobileReact, 'jsx-runtime.js') };
  }
  if (moduleName === 'react/jsx-dev-runtime') {
    return { type: 'sourceFile', filePath: path.resolve(mobileReact, 'jsx-dev-runtime.js') };
  }
  if (moduleName === 'react/compiler-runtime') {
    return { type: 'sourceFile', filePath: path.resolve(mobileReact, 'compiler-runtime.js') };
  }
  if (moduleName === 'react/package.json') {
    return { type: 'sourceFile', filePath: path.resolve(mobileReact, 'package.json') };
  }
  return context.resolveRequest(context, moduleName, platform);
};

// Limit workers to reduce memory pressure on Windows
config.maxWorkers = 2;

module.exports = config;
