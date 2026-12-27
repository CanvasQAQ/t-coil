#import <Foundation/Foundation.h>
#import <JavaScriptCore/JavaScriptCore.h>
#include <sys/stat.h>

// Embedded at build time. Input files are passed as data, never as script.
static const unsigned char source[] = {
#include "fit-script.inc"
};

static NSDictionary *readError(NSString *message) {
    JSContext *context = [JSContext currentContext];
    context.exception = [JSValue valueWithNewErrorFromMessage:message inContext:context];
    return nil;
}

static NSDictionary *readFile(NSString *path, NSNumber *limit) {
    struct stat info;
    if (stat(path.fileSystemRepresentation, &info) != 0)
        return readError([NSString stringWithFormat:@"无法读取 %@，%s", path, strerror(errno)]);
    if (!S_ISREG(info.st_mode)) return readError(@"请输入 S 参数文件路径。");
    if (info.st_size > limit.longLongValue) return readError(@"S 参数文件不能超过 16 MB。");
    NSError *error = nil;
    NSData *data = [NSData dataWithContentsOfFile:path options:0 error:&error];
    if (!data) return readError(error.localizedDescription);
    NSString *text = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    if (!text) return readError(@"无法解码 S 参数文件，请使用 UTF-8 或 ASCII。");
    return @{@"name":path.lastPathComponent, @"text":text, @"bytes":@(data.length)};
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        JSContext *context = [JSContext new];
        NSString *script = [[NSString alloc] initWithBytes:source length:sizeof(source) encoding:NSUTF8StringEncoding];
        [context evaluateScript:script];
        JSValue *result = nil;
        if (!context.exception) {
            NSMutableArray *args = [NSMutableArray array];
            for (int i = 1; i < argc; ++i) [args addObject:@(argv[i])];
            result = [context[@"FitCommand"][@"run"] callWithArguments:@[
                args, ^(NSString *path, NSNumber *limit) { return readFile(path, limit); }, @(argv[0])
            ]];
        }
        if (context.exception || !result.isString) {
            NSString *message = context.exception[@"message"].toString ?: @"无法启动参数提取。";
            fprintf(stderr, "tcoil-fit: %s\n", message.UTF8String);
            return 1;
        }
        puts(result.toString.UTF8String);
        return 0;
    }
}
