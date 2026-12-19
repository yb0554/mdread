#import "mdread-ql-bridge.h"

#include <stddef.h>
#include <stdint.h>

typedef struct {
    uint8_t *data;
    size_t len;
} QuickLookBuffer;

extern QuickLookBuffer mdread_quicklook_render_path(const char *path);
extern void mdread_quicklook_free_buffer(QuickLookBuffer buffer);

@implementation MDReadQuickLookBridge

+ (nullable NSData *)renderFileAtPath:(NSString *)path {
    if (path.length == 0) {
        return nil;
    }

    QuickLookBuffer buffer = mdread_quicklook_render_path(path.fileSystemRepresentation);
    NSData *data = nil;
    if (buffer.data != NULL && buffer.len > 0) {
        data = [NSData dataWithBytes:buffer.data length:buffer.len];
    }
    mdread_quicklook_free_buffer(buffer);
    return data;
}

@end
