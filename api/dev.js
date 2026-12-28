import worker from "./main.js";

Deno.serve({ hostname: "127.0.0.1", port: 8787 }, (request) => worker.fetch(request));
