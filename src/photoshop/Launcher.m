#import <AppKit/AppKit.h>
#include <stdint.h>
#include <string.h>

// Photoshop Actions entry points use a 32-bit SPErr and opaque message data.
// These commands only select an app window. No host suites or document access.
static void openWindow(NSString *route) {
    NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
    NSString *identifier = @"cn.aifapishou.desktop.beta4";
    NSURL *app = [NSURL fileURLWithPath:@"/Applications/AI发牌手 Beta 4.app" isDirectory:YES];
    if (![[NSBundle bundleWithURL:app].bundleIdentifier isEqualToString:identifier]) {
        app = [workspace URLForApplicationWithBundleIdentifier:identifier];
    }
    if (!app || ![[NSBundle bundleWithURL:app].bundleIdentifier isEqualToString:identifier]) {
        NSAlert *alert = [NSAlert new];
        alert.messageText = @"未找到 AI 发牌手";
        alert.informativeText = @"请将「AI发牌手 Beta 4」放入「应用程序」文件夹，打开一次后再试。";
        [alert runModal];
        return;
    }

    // Explicit destination avoids handing the URL to a different scheme handler.
    // Photoshop may unload the plug-in after return. Do not retain callbacks.
    NSWorkspaceOpenConfiguration *options = [NSWorkspaceOpenConfiguration configuration];
    options.addsToRecentItems = NO;
    [workspace openURLs:@[[NSURL URLWithString:route]]
        withApplicationAtURL:app configuration:options completionHandler:nil];
}

static int32_t invoke(const char *caller, const char *selector, NSString *route) {
    if (caller && selector && strcmp(caller, "PS Photoshop") == 0 && strcmp(selector, "Do It") == 0) {
        @autoreleasepool {
            openWindow(route);
        }
    }
    return 0;
}

__attribute__((visibility("default")))
int32_t AIPokerTools(const char *caller, const char *selector, void *message) {
    (void)message;
    return invoke(caller, selector, @"aipokerdealer://tool");
}

__attribute__((visibility("default")))
int32_t AIPokerTable(const char *caller, const char *selector, void *message) {
    (void)message;
    return invoke(caller, selector, @"aipokerdealer://dealer");
}
