/// <reference types="vite/client" />

declare const __APP_COMMIT__: string;

interface GoatCounterVars {
  path: string;
  title?: string;
  referrer?: string;
  event?: boolean;
}

interface Window {
  goatcounter?: {
    count?: (vars: GoatCounterVars) => void;
  };
}
