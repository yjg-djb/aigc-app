const path = require('node:path');
const fs = require('node:fs');
const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
const mobileRoot = path.resolve(__dirname, '../..');
const dependencyRoots = [path.resolve(__dirname, 'node_modules'), path.resolve(mobileRoot, 'node_modules')]
  .filter(directory => fs.existsSync(directory)).map(directory => fs.realpathSync(directory));
config.watchFolders = [...config.watchFolders, mobileRoot, ...dependencyRoots];
config.resolver.nodeModulesPaths = dependencyRoots;
module.exports = config;
