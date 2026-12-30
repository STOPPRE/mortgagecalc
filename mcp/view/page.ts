import { gunzipSync } from 'node:zlib'
import packed from './page.json'

/** The view as one HTML page. It is kept compressed so that no build tool can rewrite the code inside it. */
let html: string | undefined
export const viewPage = () => (html ??= gunzipSync(Buffer.from(packed.gzip, 'base64')).toString('utf8'))
