import "@testing-library/jest-dom";

declare global {
  const __HOMEALARM_TOKEN__: string;

  // Custom elements from the Lovelace card
  declare namespace JSX {
    interface IntrinsicElements {
      "homealarm-config": any;
      "homealarm-card": any;
    }
  }
}

export {};
