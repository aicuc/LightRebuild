#include <unistd.h>
#include <stdio.h>
int main(int argc, char **argv) {
    if (argc < 2) return 64;
    // Isolate yt-dlp, its onefile child and FFmpeg in a cancellable process group.
    if (setpgid(0, 0) != 0) { perror("setpgid"); return 70; }
    execv(argv[1], &argv[1]);
    perror("execv"); return 71;
}
