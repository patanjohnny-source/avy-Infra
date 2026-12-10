
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');

    // Production must use the pre-built Vite bundle.
    // Never run Vite build during server startup.
    if (!fs.existsSync(distIndexPath)) {
      console.error(
        '[startup] ERROR: dist/index.html is missing. ' +
        'Run npm run build before starting the server.'
      );
      process.exit(1);
    }

    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    app.get('*', (_req, res) => {
      res.sendFile(distIndexPath);
    });
  }
