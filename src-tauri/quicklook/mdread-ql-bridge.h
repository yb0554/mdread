#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface MDReadQuickLookBridge : NSObject

+ (nullable NSData *)renderFileAtPath:(NSString *)path;

@end

NS_ASSUME_NONNULL_END
