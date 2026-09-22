import { provideHttpClient, withFetch } from "@angular/common/http";
import { provideZoneChangeDetection } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";

import { AppComponent } from "./app/app.component";

bootstrapApplication(AppComponent, {
  providers: [
    // `zone.js` is expected in the application polyfills (Angular CLI default).
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideHttpClient(withFetch()),
  ],
}).catch((error: unknown) => {
  console.error("Briefwell failed to start", error);
});
