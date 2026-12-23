import Vue from 'unplugin-vue/bun'

await Bun.build({
  entrypoints: ['index.html'],
  outdir: 'dist',
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  plugins: [
    Vue({
      isProduction: true,
      style: {
        preprocessLang: 'scss',
      },
    }),
  ],
})
