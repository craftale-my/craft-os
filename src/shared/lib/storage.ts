import { supabase } from './supabase'

/** Open a file from a private bucket in a new tab through a short-lived signed
 *  link. The tab is opened before the request so mobile browsers do not treat
 *  it as a pop-up; it is closed again if the link cannot be made. */
export async function openPrivateFile(bucket: string, path: string): Promise<string | null> {
  const tab = window.open('', '_blank')
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 300)
  if (error || !data?.signedUrl) {
    tab?.close()
    return error?.message ?? 'Could not open the file.'
  }
  if (tab) tab.location.href = data.signedUrl
  else window.location.href = data.signedUrl
  return null
}
