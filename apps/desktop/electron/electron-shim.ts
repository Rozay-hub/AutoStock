// Electron module shim to work around module resolution issues
// This shim patches the electron require to return the internal module
// when running in Electron's main process

const Module = require('module')
const originalResolveFilename = Module._resolveFilename

// Check if we're running in Electron
const isElectron = process.versions && process.versions.electron

if (isElectron) {
  // Patch the resolve function to return 'electron' as-is for internal resolution
  Module._resolveFilename = function(request: string, parent: any, isMain: boolean, options: any) {
    if (request === 'electron') {
      // Return a special marker that tells Electron's loader to use internal module
      return 'electron'
    }
    return originalResolveFilename.call(this, request, parent, isMain, options)
  }
}

export {}
