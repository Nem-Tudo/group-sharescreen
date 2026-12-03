import Foundation
import UIKit
import StoreKit
import Capacitor

/// Selling inside the app with Apple's in-app purchase (StoreKit 2), for the
/// site's lib/appleStore.ts. App Store rule 3.1.1: plans, gifts and ads bought
/// inside an iOS app go through Apple.
///
/// This side only talks to StoreKit. It never decides whether a purchase
/// counts: every transaction goes to the site as Apple's signed JWS, the site
/// posts it to the API (sharescreen-api/server/appleIapRoutes.ts), and only
/// when the API says so does the site call `finish`. Until then StoreKit keeps
/// the transaction in `Transaction.unfinished`, so a purchase interrupted by a
/// crash, a dead network or a killed app is delivered again at the next
/// launch (`pending`) instead of being lost.
///
/// Renewals, refunds and purchases approved later (Ask to Buy) arrive on
/// `Transaction.updates`, listened to from `load()` — before the page exists —
/// and handed on as the "transaction" event, retained until the page listens.
@objc(AppStorePlugin)
public class AppStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppStorePlugin"
    public let jsName = "AppStore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "canPay", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "products", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "entitlements", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "manageSubscriptions", returnType: CAPPluginReturnPromise),
    ]

    private var updates: Task<Void, Never>?
    /// Transactions handed to the page and not finished yet, by id.
    private var held: [UInt64: Transaction] = [:]
    private let heldLock = NSLock()

    override public func load() {
        updates = Task.detached(priority: .background) { [weak self] in
            for await result in Transaction.updates {
                self?.emit(result, source: "update")
            }
        }
    }

    deinit {
        updates?.cancel()
    }

    // MARK: - Helpers

    private func hold(_ transaction: Transaction) {
        heldLock.lock()
        held[transaction.id] = transaction
        heldLock.unlock()
    }

    private func take(_ id: UInt64) -> Transaction? {
        heldLock.lock()
        defer { heldLock.unlock() }
        return held.removeValue(forKey: id)
    }

    /// The transaction inside a result, verified or not. StoreKit's own check
    /// is a convenience; the API verifies the JWS itself and is the authority.
    private func payload(_ result: VerificationResult<Transaction>) -> Transaction {
        switch result {
        case .verified(let transaction): return transaction
        case .unverified(let transaction, _): return transaction
        }
    }

    private func describe(_ result: VerificationResult<Transaction>) -> [String: Any] {
        let transaction = payload(result)
        var out: [String: Any] = [
            "jws": result.jwsRepresentation,
            "id": String(transaction.id),
            "originalId": String(transaction.originalID),
            "productId": transaction.productID,
        ]
        if case .unverified(_, let error) = result {
            out["unverified"] = error.localizedDescription
        }
        return out
    }

    private func emit(_ result: VerificationResult<Transaction>, source: String) {
        hold(payload(result))
        var data = describe(result)
        data["source"] = source
        notifyListeners("transaction", data: data, retainUntilConsumed: true)
    }

    private func periodName(_ unit: Product.SubscriptionPeriod.Unit) -> String {
        switch unit {
        case .day: return "day"
        case .week: return "week"
        case .month: return "month"
        case .year: return "year"
        @unknown default: return "unknown"
        }
    }

    private func typeName(_ type: Product.ProductType) -> String {
        switch type {
        case .autoRenewable: return "subscription"
        case .consumable: return "consumable"
        case .nonConsumable: return "nonConsumable"
        case .nonRenewable: return "nonRenewing"
        default: return "unknown"
        }
    }

    // MARK: - Methods

    @objc func canPay(_ call: CAPPluginCall) {
        call.resolve(["value": AppStore.canMakePayments])
    }

    /// The products, with Apple's own localized price — the one charged.
    @objc func products(_ call: CAPPluginCall) {
        let ids = (call.getArray("ids") as? [String]) ?? []
        Task {
            do {
                let products = try await Product.products(for: ids)
                var out: [[String: Any]] = []
                for product in products {
                    var item: [String: Any] = [
                        "id": product.id,
                        "title": product.displayName,
                        "description": product.description,
                        "displayPrice": product.displayPrice,
                        "price": NSDecimalNumber(decimal: product.price).doubleValue,
                        "currency": product.priceFormatStyle.currencyCode,
                        "type": self.typeName(product.type),
                    ]
                    if let subscription = product.subscription {
                        item["period"] = [
                            "unit": self.periodName(subscription.subscriptionPeriod.unit),
                            "value": subscription.subscriptionPeriod.value,
                        ]
                        if let offer = subscription.introductoryOffer {
                            item["introOffer"] = [
                                "displayPrice": offer.displayPrice,
                                "periodUnit": self.periodName(offer.period.unit),
                                "periodValue": offer.period.value,
                                "periodCount": offer.periodCount,
                                "free": offer.paymentMode == .freeTrial,
                            ]
                            item["introEligible"] = await subscription.isEligibleForIntroOffer
                        }
                    }
                    out.append(item)
                }
                call.resolve(["products": out])
            } catch {
                call.reject(error.localizedDescription, "products_failed")
            }
        }
    }

    /// Buys one product, signing `appAccountToken` (a UUID from the API) into
    /// the transaction. Resolves with the outcome; never finishes anything.
    @objc func purchase(_ call: CAPPluginCall) {
        guard let productId = call.getString("productId"), !productId.isEmpty else {
            call.reject("productId is required", "bad_request")
            return
        }
        guard let tokenString = call.getString("appAccountToken"), let token = UUID(uuidString: tokenString) else {
            call.reject("appAccountToken must be a UUID", "bad_request")
            return
        }
        Task {
            do {
                guard let product = try await Product.products(for: [productId]).first else {
                    call.reject("Product not found", "not_found")
                    return
                }
                let result = try await product.purchase(options: [.appAccountToken(token)])
                switch result {
                case .success(let verification):
                    self.hold(self.payload(verification))
                    var data = self.describe(verification)
                    data["status"] = "success"
                    call.resolve(data)
                case .pending:
                    // Ask to Buy, or a payment that needs the bank: the
                    // transaction arrives later on Transaction.updates.
                    call.resolve(["status": "pending"])
                case .userCancelled:
                    call.resolve(["status": "cancelled"])
                @unknown default:
                    call.resolve(["status": "unknown"])
                }
            } catch {
                call.reject(error.localizedDescription, "purchase_failed")
            }
        }
    }

    /// Marks a transaction as delivered. Only after the API accepted it.
    @objc func finish(_ call: CAPPluginCall) {
        guard let raw = call.getString("id"), let id = UInt64(raw) else {
            call.reject("id is required", "bad_request")
            return
        }
        Task {
            if let transaction = self.take(id) {
                await transaction.finish()
                call.resolve(["finished": true])
                return
            }
            for await result in Transaction.unfinished {
                let transaction = self.payload(result)
                if transaction.id == id {
                    await transaction.finish()
                    call.resolve(["finished": true])
                    return
                }
            }
            call.resolve(["finished": false])
        }
    }

    /// Every transaction StoreKit still holds unfinished — what the page posts
    /// to the API at launch.
    @objc func pending(_ call: CAPPluginCall) {
        Task {
            var out: [[String: Any]] = []
            for await result in Transaction.unfinished {
                self.hold(self.payload(result))
                out.append(self.describe(result))
            }
            call.resolve(["transactions": out])
        }
    }

    /// The subscriptions this Apple ID holds now. With `sync: true` it first
    /// asks the App Store (Restore Purchases, which may ask for the password).
    @objc func entitlements(_ call: CAPPluginCall) {
        let sync = call.getBool("sync") ?? false
        Task {
            if sync {
                do {
                    try await AppStore.sync()
                } catch {
                    call.reject(error.localizedDescription, "sync_failed")
                    return
                }
            }
            var out: [[String: Any]] = []
            for await result in Transaction.currentEntitlements {
                out.append(self.describe(result))
            }
            call.resolve(["transactions": out])
        }
    }

    /// Apple's own sheet to change plan or cancel.
    @objc func manageSubscriptions(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let scene = self.bridge?.viewController?.view.window?.windowScene else {
                call.reject("No window", "no_window")
                return
            }
            do {
                try await AppStore.showManageSubscriptions(in: scene)
                call.resolve()
            } catch {
                call.reject(error.localizedDescription, "manage_failed")
            }
        }
    }
}
