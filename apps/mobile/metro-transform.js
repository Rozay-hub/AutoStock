/**
 * Custom Metro transformer.
 *
 * RN 0.81 bug: VirtualView NativeComponents use nested Readonly types in event
 * payloads which cause @react-native/babel-plugin-codegen to throw a SyntaxError.
 * Those components are experimental and unused — replace with empty modules.
 */
const upstreamTransformer = require('@expo/metro-config/babel-transformer');

module.exports = {
  transform(params) {
    const fn = params.filename;

    if (fn.includes('VirtualView') && fn.includes('NativeComponent')) {
      return upstreamTransformer.transform({
        ...params,
        src: 'module.exports = {};',
      });
    }

    return upstreamTransformer.transform(params);
  },
};
