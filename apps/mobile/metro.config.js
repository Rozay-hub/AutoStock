const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');
const mobileModules = path.resolve(projectRoot, 'node_modules');
const mobileReact = path.resolve(mobileModules, 'react');
const autostockCore = path.resolve(monorepoRoot, 'packages', 'core', 'src', 'index.ts');
const autostockSchema = path.resolve(monorepoRoot, 'packages', 'schema', 'src', 'index.ts');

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

// Block Metro from crawling other apps, and from transforming a broken
// experimental RN 0.81 file whose codegen Flow types cause a SyntaxError.
config.resolver.blockList = [
  /apps[\/\\]desktop[\/\\].*/,
  /apps[\/\\]api[\/\\].*/,
  /apps[\/\\]web[\/\\].*/,
  /node_modules[\/\\]react-native[\/\\]src[\/\\]private[\/\\]components[\/\\]virtualview[\/\\]VirtualViewExperimentalNativeComponent\.js$/,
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
  if (moduleName === '@autostock/core') {
    return { type: 'sourceFile', filePath: autostockCore };
  }
  if (moduleName === '@autostock/schema') {
    return { type: 'sourceFile', filePath: autostockSchema };
  }
  // RN 0.81 codegen bug: nested Readonly in event types causes SyntaxError.
  // VirtualView is experimental and unused by our app — stub it out.
  if (moduleName.includes('VirtualViewExperimentalNativeComponent')) {
    return { type: 'empty' };
  }
  // Root node_modules has react-native 0.85.3 (for other workspaces).
  // Packages at the monorepo root (expo, expo-modules-core, etc.) resolve
  // react-native via standard Node resolution and find 0.85.3, causing
  // duplicate modules with split initialization state (→ black screen crash).
  // Force ALL react-native imports to the mobile app's pinned 0.81.5 copy.
  if (moduleName === 'react-native') {
    return { type: 'sourceFile', filePath: path.resolve(mobileModules, 'react-native', 'index.js') };
  }
  if (moduleName.startsWith('react-native/')) {
    const subPath = moduleName.slice('react-native/'.length);
    const mobileRNRoot = path.resolve(mobileModules, 'react-native');
    // Pass an absolute path — Metro handles extension resolution for us.
    return context.resolveRequest(context, path.resolve(mobileRNRoot, subPath), platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

// Custom transformer: prevents codegen from running on a broken RN 0.81 file
config.transformer.babelTransformerPath = require.resolve('./metro-transform.js');

// Limit workers to reduce memory pressure on Windows
config.maxWorkers = 2;

module.exports = config;
