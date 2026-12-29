/** Reading a blob's bytes and text, also where Blob has no `arrayBuffer` (older engines, jsdom). */

/** A blob's bytes. */
export function bytesOf(blob: Blob): Promise<Uint8Array> {
	if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then((b) => new Uint8Array(b));
	return new Promise((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
		r.onerror = () => reject(r.error);
		r.readAsArrayBuffer(blob);
	});
}

/** A blob's text, read as UTF-8. */
export const textOf = async (blob: Blob): Promise<string> => new TextDecoder().decode(await bytesOf(blob));
