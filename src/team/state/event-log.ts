import { appendFile } from 'node:fs/promises';

export async function appendTeamEventRecord(path: string, event: object): Promise<void> {
  // Keep the preceding record readable if its write stopped before the newline.
  // Both delimiters travel with the new record in the same append.
  await appendFile(path, `\n${JSON.stringify(event)}\n`, 'utf8');
}
