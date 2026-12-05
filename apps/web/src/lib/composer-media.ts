export function stopMediaTracks(stream?: MediaStream) {
  stream?.getTracks().forEach(track => track.stop());
}

export function recordingFormat(kind: "audio" | "video", supported: (type: string) => boolean) {
  return (kind === "audio" ? ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"]
    : ["video/webm;codecs=vp8,opus", "video/mp4", "video/webm"]).find(supported);
}

export function clipFileError(file: Pick<File, "size" | "type">) {
  if (file.size < 1 || file.size > 25 * 1024 * 1024) return "Choose a nonempty file of 25 MB or less.";
  if (!/^(image\/(png|jpeg|webp|gif)|video\/(webm|mp4)|audio\/(webm|mpeg|mp4|ogg|wav)|text\/(plain|csv)|application\/(pdf|json))$/i.test(file.type))
    return "Choose a supported image, video, audio, PDF, JSON, or text file.";
}
