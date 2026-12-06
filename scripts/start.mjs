const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error('Orbit requer Node.js 22.13 ou superior com SQLite nativo. Instale o Node.js e tente novamente.');
  process.exit(1);
}
try { await import('node:sqlite'); }
catch { console.error('Este runtime não oferece node:sqlite. Use uma instalação completa e compatível do Node.js.'); process.exit(1); }
await import('../server.mjs');
