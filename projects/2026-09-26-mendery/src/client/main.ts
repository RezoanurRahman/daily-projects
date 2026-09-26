/**
 * Mendery browser entry point.
 *
 * Registers the `menderyApp` Alpine data component, exposes Alpine on the
 * window for debugging, and starts the framework once the module loads.
 */

import "./styles.css";
// Alpine ships plain JavaScript with no bundled type declarations and this
// workspace does not depend on @types/alpinejs, so the import stays untyped.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- see note above
// @ts-ignore -- alpinejs has no type declarations
import Alpine from "alpinejs";

import { menderyApp } from "./app";

declare global {
  interface Window {
    Alpine: typeof Alpine;
  }
}

Alpine.data("menderyApp", menderyApp);
window.Alpine = Alpine;
Alpine.start();
