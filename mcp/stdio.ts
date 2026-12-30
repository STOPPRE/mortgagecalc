import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { createServer } from './server'

// Everything on stdout is protocol, so anything a library logs has to go to stderr.
console.log = console.info = console.debug = console.error

serveStdio(createServer)
