import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

// Keep a single process alive for a suite or benchmark. The bridge emits one
// response per request in input order, including requests it cannot parse.
export class NativeClient {
  #child
  #done
  #pending = []
  #closed = false
  #failure

  constructor(binary = fileURLToPath(new URL('../build/native/himeji-ai', import.meta.url))) {
    const child = this.#child = spawn(binary, [], { stdio: 'pipe' })
    let stderr = ''
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-2048) })
    child.on('error', error => this.#fail(error))
    child.stdin.on('error', error => this.#fail(error))
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      const next = this.#pending.shift()
      if (!next) return this.#fail(new Error('Unexpected native response'))
      try {
        const reply = JSON.parse(line)
        if (reply.error !== undefined) next.reject(new Error(reply.error))
        else next.resolve(reply)
      } catch (error) {
        next.reject(error)
      }
    })
    this.#done = new Promise(resolve => child.once('close', (code, signal) => {
      if (code !== 0 || !this.#closed || this.#pending.length)
        this.#fail(new Error(`Native engine exited (${signal ?? code}) ${stderr.trim()}`))
      resolve()
    }))
  }

  #fail(error) {
    this.#failure ??= error
    for (const job of this.#pending.splice(0)) job.reject(this.#failure)
  }

  async request(payload) {
    if (this.#failure) throw this.#failure
    if (this.#closed) throw new Error('Native engine is closed')
    const line = JSON.stringify(payload) + '\n'
    return new Promise((resolve, reject) => {
      this.#pending.push({ resolve, reject })
      this.#child.stdin.write(line)
    })
  }

  async close() {
    if (!this.#closed) {
      this.#closed = true
      this.#child.stdin.end()
    }
    await this.#done
    if (this.#failure) throw this.#failure
  }
}
