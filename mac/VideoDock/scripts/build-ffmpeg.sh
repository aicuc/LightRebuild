#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/../vendor"
mkdir -p ffmpeg-src
if [[ ! -f ffmpeg-src/configure ]]; then tar -xf ffmpeg-7.1.1.tar.xz --strip-components=1 -C ffmpeg-src; fi
cd ffmpeg-src
./configure --prefix="$PWD/../ffmpeg-portable" --cc=/usr/bin/clang --arch=arm64 --target-os=darwin \
 --disable-autodetect --disable-everything --disable-network --disable-shared --enable-static \
 --disable-doc --disable-debug --disable-x86asm --disable-programs --enable-ffmpeg --enable-ffprobe \
 --enable-protocol=file,pipe --enable-demuxer=mov,matroska,aac,mp3,mpegts,flv,ogg \
 --enable-muxer=mp4,mov,ipod,matroska,mp3,webm --enable-parser=aac,h264,hevc,av1,vp9,mpegaudio,opus \
 --enable-decoder=aac,h264,hevc,av1,vp9,mp3,opus,vorbis \
 --enable-bsf=aac_adtstoasc,extract_extradata,vp9_superframe,av1_metadata,h264_mp4toannexb,hevc_mp4toannexb \
 --extra-cflags=-mmacosx-version-min=14.0 --extra-ldflags=-mmacosx-version-min=14.0 > ../ffmpeg-configure.log
make -j8 > ../ffmpeg-build.log 2>&1
make install > ../ffmpeg-install.log 2>&1
