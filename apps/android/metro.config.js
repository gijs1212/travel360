const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const path = require('node:path');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const root = path.resolve(__dirname, '../..');
const config = {
  watchFolders: [root],
  resolver: {
    nodeModulesPaths: [path.join(__dirname, 'node_modules'), path.join(root, 'node_modules')],
    resolveRequest(context, moduleName, platform) {
      const request = moduleName === 'zod' ? require.resolve('zod', {paths: [root]}) : moduleName;
      return context.resolveRequest(context, request, platform);
    },
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
