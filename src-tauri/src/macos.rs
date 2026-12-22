//! Native macOS functionality that Tauri does not expose: paginated PDF
//! export through WebKit's print pipeline, printing with backgrounds,
//! page snapshots (visual tests) and the pasteboard.
//!
//! Every function taking a `WKWebView` must run on the main thread; callers
//! reach it through `WebviewWindow::with_webview`.

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject};
use objc2::{
    AllocAnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel,
};
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSPasteboard, NSPasteboardTypeString,
    NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob,
};
use objc2_foundation::{
    NSDictionary, NSError, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL,
};
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
use std::cell::RefCell;
use std::ffi::c_void;
use std::path::Path;

/// A4 in PostScript points.
const A4: NSSize = NSSize::new(595.2756, 841.8898);

type PrintDone = Box<dyn FnOnce(bool)>;

pub struct PrintDelegateIvars {
    done: RefCell<Option<PrintDone>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MDViewPrintDelegate"]
    #[ivars = PrintDelegateIvars]
    pub struct PrintDelegate;

    impl PrintDelegate {
        #[unsafe(method(printOperationDidRun:success:contextInfo:))]
        fn did_run(&self, _operation: &NSPrintOperation, success: Bool, _context: *mut c_void) {
            let done = self.ivars().done.borrow_mut().take();
            if let Some(done) = done {
                done(success.as_bool());
            }
        }
    }
);

impl PrintDelegate {
    fn new(mtm: MainThreadMarker, done: PrintDone) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(PrintDelegateIvars {
            done: RefCell::new(Some(done)),
        });
        unsafe { msg_send![super(this), init] }
    }
}

thread_local! {
    /// Keeps print delegates alive until their callback has fired
    /// (NSPrintOperation does not retain its delegate).
    static DELEGATES: RefCell<Vec<Retained<PrintDelegate>>> = const { RefCell::new(Vec::new()) };
}

/// Makes WebKit print CSS backgrounds (code blocks, tables, callouts) the way
/// Electron's `printBackground: true` did. Requires macOS 13.3+.
fn enable_background_printing(webview: &WKWebView) {
    unsafe {
        let preferences = webview.configuration().preferences();
        if preferences.respondsToSelector(sel!(setShouldPrintBackgrounds:)) {
            preferences.setShouldPrintBackgrounds(true);
        }
    }
}

fn a4_print_info() -> Retained<NSPrintInfo> {
    let info = NSPrintInfo::init(NSPrintInfo::alloc());
    info.setPaperSize(A4);
    // Page margins come from the stylesheet's `@page` rule, as in Electron's
    // `preferCSSPageSize` + `marginType: none` configuration.
    info.setTopMargin(0.0);
    info.setBottomMargin(0.0);
    info.setLeftMargin(0.0);
    info.setRightMargin(0.0);
    info.setHorizontallyCentered(false);
    info.setVerticallyCentered(false);
    info
}

fn run_print_operation(
    webview: &WKWebView,
    info: &NSPrintInfo,
    job_title: &str,
    interactive: bool,
    done: PrintDone,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("printing must run on the main thread")?;
    if !webview.respondsToSelector(sel!(printOperationWithPrintInfo:)) {
        return Err("This version of macOS cannot print web content.".into());
    }
    enable_background_printing(webview);

    let operation = unsafe { webview.printOperationWithPrintInfo(info) };
    operation.setShowsPrintPanel(interactive);
    operation.setShowsProgressPanel(interactive);
    operation.setJobTitle(Some(&NSString::from_str(job_title)));
    // WebKit renders blank pages unless the print view has a real frame.
    if let Some(view) = operation.view() {
        view.setFrame(webview.bounds());
    }
    let window = webview
        .window()
        .ok_or("the document window is not available")?;

    let delegate = PrintDelegate::new(mtm, done);
    let target: &AnyObject = &delegate;
    unsafe {
        operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            &window,
            Some(target),
            Some(sel!(printOperationDidRun:success:contextInfo:)),
            std::ptr::null_mut(),
        );
    }
    DELEGATES.with(|delegates| {
        let mut delegates = delegates.borrow_mut();
        // Drop delegates whose operation has finished.
        delegates.retain(|d| d.ivars().done.borrow().is_some());
        delegates.push(delegate);
    });
    Ok(())
}

/// Shows the system print panel for the page (A4 default, backgrounds on).
/// The job title is what the panel's "Save as PDF" suggests as the file name.
pub fn print(webview: &WKWebView, job_title: &str) -> Result<(), String> {
    let info = a4_print_info();
    run_print_operation(webview, &info, job_title, true, Box::new(|_| {}))
}

/// Writes a paginated A4 PDF of the page to `path` without showing any UI.
/// `title` becomes the PDF's Title.
pub fn export_pdf(
    webview: &WKWebView,
    path: &Path,
    title: &str,
    done: impl FnOnce(Result<(), String>) + 'static,
) -> Result<(), String> {
    let info = a4_print_info();
    let url = NSURL::from_file_path(path).ok_or("invalid PDF path")?;
    unsafe {
        info.setJobDisposition(NSPrintSaveJob);
        let url_object: &AnyObject = &url;
        info.dictionary().insert(NSPrintJobSavingURL, url_object);
    }
    let path = path.to_path_buf();
    run_print_operation(
        webview,
        &info,
        title,
        false,
        Box::new(move |success| {
            if success && path.is_file() {
                done(Ok(()));
            } else {
                done(Err("PDF export did not complete.".into()));
            }
        }),
    )
}

/// Captures the visible page as PNG bytes.
pub fn snapshot_png(webview: &WKWebView, done: impl FnOnce(Result<Vec<u8>, String>) + 'static) {
    let done = RefCell::new(Some(done));
    let block = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        let Some(done) = done.borrow_mut().take() else {
            return;
        };
        let result = unsafe { image.as_ref() }
            .ok_or_else(|| {
                unsafe { error.as_ref() }.map_or_else(
                    || "snapshot failed".to_owned(),
                    |e| e.localizedDescription().to_string(),
                )
            })
            .and_then(png_bytes);
        done(result);
    });
    // The webview extends under the title bar (full-size content view);
    // capture only the area the page is laid out in.
    let configuration = unsafe { WKSnapshotConfiguration::new(MainThreadMarker::from(webview)) };
    if let Some(window) = webview.window() {
        let visible = window.contentLayoutRect();
        let bounds = webview.bounds();
        unsafe {
            configuration.setRect(NSRect::new(
                NSPoint::new(0.0, 0.0),
                NSSize::new(
                    bounds.size.width,
                    visible.size.height.min(bounds.size.height),
                ),
            ))
        };
    }
    unsafe {
        webview.takeSnapshotWithConfiguration_completionHandler(Some(&configuration), &block)
    };
}

fn png_bytes(image: &NSImage) -> Result<Vec<u8>, String> {
    let tiff = image
        .TIFFRepresentation()
        .ok_or("snapshot has no bitmap data")?;
    let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("snapshot bitmap is invalid")?;
    let png = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }
    .ok_or("PNG encoding failed")?;
    Ok(png.to_vec())
}

pub fn copy_to_clipboard(text: &str) -> bool {
    let pasteboard = NSPasteboard::generalPasteboard();
    pasteboard.clearContents();
    pasteboard.setString_forType(&NSString::from_str(text), unsafe { NSPasteboardTypeString })
}
