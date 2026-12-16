import { randomUUID } from 'node:crypto'
import { lstat, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

// Replace a regular file through a sibling temporary file so an interrupted
// write cannot leave the previous content truncated.
export async function atomicWriteFile(
  path: string,
  content: string | Uint8Array,
  encoding: BufferEncoding = 'utf8',
): Promise<void> {
  let mode = 0o666
  try {
    const existing = await lstat(path)
    if (!existing.isFile()) {
      throw new Error(`Refusing to atomically replace non-regular file ${path}`)
    }
    mode = existing.mode & 0o777
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

  const temporaryPath = join(
    dirname(path),
    `.${basename(path)}.omx-tmp-${process.pid}-${randomUUID()}.tmp`,
  )
  try {
    await writeFile(temporaryPath, content, {
      encoding,
      flag: 'wx',
      mode,
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      await rm(temporaryPath, { force: true }).catch(() => {})
    }
    throw error
  }
  try {
    await rename(temporaryPath, path)
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {})
    throw error
  }
}
