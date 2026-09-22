// `node src/preflight.js`: print the production preflight for THIS environment.
// Exit 0 only when sale-ready; 2 when runnable but not sale-ready; 1 otherwise.
// Prints names and outcomes only (see production-preflight.js).
import { productionPreflight } from "./production-preflight.js";

const report = productionPreflight(process.env);
console.log(JSON.stringify({ severity: report.saleReady ? "INFO" : "WARNING", message: "events production preflight", ...report }, null, 2));
process.exit(report.saleReady ? 0 : report.runnable ? 2 : 1);
