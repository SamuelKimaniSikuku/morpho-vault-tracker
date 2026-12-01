# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

## Vault Watch yield details

Morpho vault details show a source-reported 30-day realized APY, vault-level fees, and an optional token-denominated earnings estimate. The average and fees use Morpho's public Read API; they load independently of the existing investment breakdown. Rates excluding rewards are compared on the same basis. The historical rate includes losses, and missing values stay unknown.

The calculator uses `amount × ((1 + netAPY / 100)^(days / 365) - 1)`. It assumes a constant net APY, excludes rewards, and never deducts fees a second time. Estimates require fresh data. Nothing is deposited and calculator inputs are not saved or sent to a service.

Source maintenance: as checked on December 1, 2026, the existing GraphQL responses warn of field removals on January 25, 2027; [Morpho's migration guide](https://docs.morpho.org/developers/api/migrate-from-graphql/) gives January 29 for the full shutdown. Migrate the remaining GraphQL monitoring, allocations and loan integrations before the earlier date. The new average and fee requests already use the Read API, but the current-yield breakdown still depends on the existing GraphQL integration.
