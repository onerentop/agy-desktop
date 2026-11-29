import Capacitor
import UIKit

class AgyViewController: CAPBridgeViewController {
    private static let porcelainBg = UIColor(
        red: 246.0 / 255.0,
        green: 247.0 / 255.0,
        blue: 249.0 / 255.0,
        alpha: 1.0
    )

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(AgyNativePlugin())
    }

    override open func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.porcelainBg
        webView?.isOpaque = false
        webView?.backgroundColor = Self.porcelainBg
        webView?.scrollView.backgroundColor = Self.porcelainBg
        webView?.scrollView.bounces = false
    }

    override open var preferredStatusBarStyle: UIStatusBarStyle {
        return .darkContent
    }
}
