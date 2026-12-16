export default {
  env: {
    cjs: {
      plugins: [
        '@babel/plugin-transform-modules-commonjs',
      ],
    },
  },
  // replaces the former `loose: true` option of the object-rest-spread plugin
  // `pureGetters` is left out: in Babel 8 it drops computed keys of unused bindings in rest destructuring
  // (e.g. `const { [ROLE.QUERY]: _, ...rest } = obj`), producing wrong output
  assumptions: {
    ignoreFunctionLength: true,
    objectRestNoSymbols: true,
    setSpreadProperties: true,
  },
  presets: [
    [
      '@babel/preset-env',
      {
        modules: false,
      },
    ],
  ],
  plugins: [
    '@babel/plugin-transform-object-rest-spread',
    '@babel/plugin-transform-export-namespace-from',
  ],
};
