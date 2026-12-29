# Homebrew keeps ffmpeg-full off the PATH, so look for it directly.
for d in /opt/homebrew/opt/ffmpeg-full/bin /usr/local/opt/ffmpeg-full/bin; do
  if [ -x "$d/ffmpeg" ]; then export PATH="$d:$PATH"; break; fi
done
