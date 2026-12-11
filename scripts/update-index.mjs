#!/usr/bin/env node
/**
 * Refresh `market/index.json` from the package manifest and the current commit.
 *
 * Run this right after tagging a release and before publishing it. The index
 * pins git sources to a full commit, so it must be regenerated from the commit
 * that carries the release, never from a branch name.
 *
 *   node scripts/update-index.mjs            # add/refresh the current version
 *   node scripts/update-index.mjs --print    # show the result without writing
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const indexPath = join(root, 'market', 'index.json')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const index = JSON.parse(readFileSync(indexPath, 'utf8'))

const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const remote = execFileSync('git', ['config', '--get', 'remote.origin.url'], { cwd: root, encoding: 'utf8' }).trim()
const repoUrl = remote
  .replace(/^git\+/, '')
  .replace(/\.git$/, '')
  .replace(/^git@github\.com:/, 'https://github.com/')

const entry = index.plugins.find(plugin => plugin.name === manifest.name)
if (entry === undefined) {
  console.error(`index has no entry for ${manifest.name}; add one first`)
  process.exit(1)
}

const existing = entry.versions.find(version => version.version === manifest.version)
const next = {
  version: manifest.version,
  publishTimestamp: Math.floor(Date.now() / 1000),
  source: { type: 'git', url: repoUrl, commit },
  ...(manifest.engines?.dsh === undefined ? {} : { engines: { dsh: manifest.engines.dsh } }),
}

if (existing === undefined) entry.versions.push(next)
else Object.assign(existing, next)

entry.repository = { ...entry.repository, url: repoUrl }
entry.homepage = `${repoUrl}#readme`

const text = `${JSON.stringify(index, null, 2)}\n`
if (process.argv.includes('--print')) process.stdout.write(text)
else {
  writeFileSync(indexPath, text)
  console.log(`index updated: ${manifest.name}@${manifest.version} -> ${commit.slice(0, 12)}`)
}
