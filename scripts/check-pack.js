if (process.platform === 'win32') {
  console.error('Publish from macOS: packing on Windows drops the execute bits of the Mac files, which breaks every Mac install.');
  process.exit(1);
}
