import { sxzz } from '@sxzz/eslint-config'

export default sxzz(
  {
    baseline: {
      ignoreFeatures: ['top-level-await'],
    },
  },
  {
    files: ['examples/**'],
    rules: {
      // the examples intentionally use the standard webpack ecosystem
      'e18e/ban-dependencies': 'off',
    },
  },
).removeRules('unicorn/filename-case')
