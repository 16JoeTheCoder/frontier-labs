import { defineConfig, type Plugin } from 'vite';
import { brotliCompressSync, constants as zlibConst } from 'node:zlib';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const LIMITS = {
  jsBootBytes: 380 * 1024,     // 380 KB exact (Handoff 3 HUD + Sync bump)
  bootCoreBytes: 580 * 1024,   // 580 KB exact
  floor1Bytes: 490 * 1024,     // 490 KB exact
  totalBootBytes: 1500 * 1024, // 1,500 KB exact (Handoff 3 bump)
  bootAudioBytes: 0,           // 0 KB boot audio
};

function brotliSize(filePath: string): number {
  return brotliCompressSync(readFileSync(filePath), {
    params: { [zlibConst.BROTLI_PARAM_QUALITY]: 11 },
  }).byteLength;
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function bootBudgetGatePlugin(): Plugin {
  return {
    name: 'frontier-boot-budget-gate',
    closeBundle() {
      const distDir = resolve(__dirname, 'dist');
      const files = walkFiles(distDir);

      const bootJs = files
        .filter((f) => f.endsWith('.js') && !f.includes('lazy-'))
        .reduce((sum, f) => sum + brotliSize(f), 0);

      const glbBrotli = (prefix: string) => {
        const match = files.find((f) => f.endsWith('.glb') && f.includes(prefix));
        return match ? brotliSize(match) : 0;
      };

      const bootCore = glbBrotli('boot_core');
      const floor1 = glbBrotli('floor1_office');
      const bootAudio = files
        .filter((f) => /\.(opus|webm|ogg|mp3|m4a|wav)$/i.test(f))
        .reduce((sum, f) => sum + statSync(f).size, 0);

      const totalBoot = bootJs + bootCore + floor1;
      const errors: string[] = [];

      if (bootJs > LIMITS.jsBootBytes) errors.push(`Boot JS ${bootJs}B > ${LIMITS.jsBootBytes}B`);
      if (bootCore > LIMITS.bootCoreBytes) errors.push(`boot_core ${bootCore}B > ${LIMITS.bootCoreBytes}B`);
      if (floor1 > LIMITS.floor1Bytes) errors.push(`floor1_office ${floor1}B > ${LIMITS.floor1Bytes}B`);
      if (totalBoot > LIMITS.totalBootBytes) errors.push(`Total boot ${totalBoot}B > ${LIMITS.totalBootBytes}B`);
      if (bootAudio > LIMITS.bootAudioBytes) errors.push(`Boot audio ${bootAudio}B > 0B (move audio to R2!)`);

      console.log(
        `[BOOT BUDGET] JS(br): ${(bootJs / 1024).toFixed(1)}KB | boot_core(br): ${(bootCore / 1024).toFixed(1)}KB | floor1(br): ${(floor1 / 1024).toFixed(1)}KB | Total: ${(totalBoot / 1024).toFixed(1)}KB / 1500KB`
      );
      if (errors.length) {
        throw new Error(`BOOT BUDGET EXCEEDED:\n - ${errors.join('\n - ')}`);
      }
    },
  };
}

export default defineConfig({
  base: '/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          preact: ['preact', '@preact/signals'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
    },
  },
  plugins: [bootBudgetGatePlugin()],
});
