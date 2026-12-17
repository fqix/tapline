#!/usr/bin/env node
// Build the end-to-end tests and their scratch workspace, then run them in VS Code:
// `node scripts/e2e.mjs [--build-only] [--record]`. Requires the core for this platform
// (`npm run core:build`) and Go 1.25+ for the HTTP/3 probe; the extension bundle
// itself is built here, so a stale dist/ cannot silently abort the test host.
// Public SOCKS5 tests also require curl and network access to https://example.com.
// `--record` ffmpeg-captures the X11 display while VS Code runs and writes
// `out/e2e-recording.mp4` when the test host exits.
import { build } from 'esbuild'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'out')
const tests = readdirSync(join(ROOT, 'src', 'e2e')).filter((f) => f.endsWith('.test.ts'))

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
// Same bundle `npm run build` produces; without it the test host runs whatever dist/
// happens to hold and can exit before mocha reports anything.
execFileSync(process.execPath, [join(ROOT, 'esbuild.mjs')], { cwd: ROOT, stdio: 'inherit' })
// Build before launching VS Code so compilation is outside the test timeout.
// Fail explicitly if Go or its dependencies are missing; never silently skip H3.
execFileSync(
    process.env.TAPLINE_GO || 'go',
    [
        'build',
        '-mod=readonly',
        '-o',
        join(OUT, process.platform === 'win32' ? 'h3-probe.exe' : 'h3-probe'),
        '.'
    ],
    {
        cwd: join(ROOT, 'examples', 'h3-probe'),
        stdio: 'inherit',
        env: { ...process.env, GOWORK: 'off' }
    }
)
await build({
    entryPoints: tests.map((f) => join(ROOT, 'src', 'e2e', f)),
    outdir: join(OUT, 'e2e'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['vscode', 'mocha'],
    sourcemap: 'inline',
    logLevel: 'info'
})

// Fresh user profile exercises legacy global-setting migration. A fixed MCP port away
// from the default so a developer's own agent never collides, and no host to decrypt so
// capture starts without a trusted CA.
const workspace = join(OUT, 'e2e-workspace')
const userSettings = join(OUT, 'e2e-user-data', 'User')
mkdirSync(userSettings, { recursive: true })
mkdirSync(join(workspace, 'mocks'), { recursive: true })
writeFileSync(
    join(userSettings, 'settings.json'),
    JSON.stringify(
        {
            'tapline.mcp.port': 3627,
            'tapline.ssl.hosts': [],
            'tapline.autoStart': false,
            'tapline.rules': []
        },
        null,
        2
    )
)
writeFileSync(join(workspace, 'mocks', 'users.json'), '[{"id":1,"name":"mock"}]')

const record = process.argv.includes('--record')
let recorder
if (record) {
    const out = join(OUT, 'e2e-recording.mp4')
    recorder = spawn(
        'ffmpeg',
        [
            '-f',
            'x11grab',
            '-framerate',
            '15',
            '-i',
            ':0.0',
            '-preset',
            'ultrafast',
            '-crf',
            '23',
            '-y',
            out
        ],
        { stdio: 'ignore' }
    )
}

try {
    if (!process.argv.includes('--build-only'))
        execFileSync('npx', ['vscode-test'], { cwd: ROOT, stdio: 'inherit', shell: true })
} finally {
    if (recorder) {
        recorder.kill('SIGINT')
        await new Promise((resolve) => recorder.on('exit', resolve))
    }
}
