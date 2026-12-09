import nextVitals from "eslint-config-next/core-web-vitals";

const config = [
  ...nextVitals,
  {
    rules: {
      // New in eslint-plugin-react-hooks v7. The remaining hits are deliberate
      // external-store syncs (localStorage theme) and polling loops, not bugs.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  { ignores: [".next/**", "out/**", "node_modules/**", "next-env.d.ts"] },
];

export default config;
