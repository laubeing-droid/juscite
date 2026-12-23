// Docxodus engine bootstrap for the docs Host — the same .NET 10 OOXML engine
// (compiled to WASM) the ooxmlRedline tools use, loaded headless. The docs Host owns
// all document I/O, so it owns building redlined comparisons from the canonical
// bytes and their historical revisions.
//
// Docxodus ships its WASM runtime alongside its entrypoint (dist/index.js →
// dist/wasm). The package's exports map hides package.json, so resolve the main
// entry with import.meta.resolve and walk to its sibling wasm dir. Keep it a file
// URL: Docxodus imports base + "_framework/dotnet.js", and a Windows drive path
// is not a valid import specifier.
const wasmBase = new URL("wasm/", import.meta.resolve("docxodus")).href

let engine

// The .NET 10 runtime in Docxodus 13 prints "MONO_WASM: Jiterpreter table N is not
// yet initialized" through console.log (stdout) while it starts, which corrupts
// JSON read from a child's stdout. Docxodus passes no runtime options through, so
// drop exactly those lines during initialize. The runtime binds its print sink to
// the console.log in effect at startup, so later notices of that kind stay dropped;
// all other output passes, including the runtime's "is out of space" warning.
// console.log is restored unless something replaced it meanwhile (the Host loads
// this loader alongside the structural leaf's own, so a concurrent start can leave
// the other's filter installed).
async function withoutJiterpreterNotices(start) {
  const log = console.log
  const quiet = (...args) => {
    if (typeof args[0] === "string" && /^MONO_WASM: Jiterpreter table \d+ is not yet initialized/.test(args[0])) return
    log.apply(console, args)
  }
  console.log = quiet
  try {
    await start()
  } finally {
    if (console.log === quiet) console.log = log
  }
}

export function docxodus() {
  if (!engine)
    engine = import("docxodus/core").then(async (dx) => {
      if (!dx.isInitialized()) await withoutJiterpreterNotices(() => dx.initialize(wasmBase))
      return dx
    })
  return engine
}
