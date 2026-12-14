import Foundation
import Observation

// Where the server is and the token that signs in to it. The address is kept
// in UserDefaults; the token, which acts as the member, in the Keychain.
@MainActor
@Observable
final class Session {
    private static let serverKey = "serverURL"
    private static let tokenAccount = "api-token"

    private(set) var client: APIClient?

    init() {
        if let server = UserDefaults.standard.string(forKey: Self.serverKey),
           let url = URL(string: server),
           let token = Keychain.read(account: Self.tokenAccount) {
            client = APIClient(baseURL: url, token: token)
        }
    }

    // The hosted Clementine. Someone who runs their own server types its
    // address instead.
    static let defaultServer = "https://abacus-household.fly.dev"

    // Signs in with the web app's email and password: the server answers with
    // a device token, which is then kept as a pasted one would be.
    func signIn(server: String, email: String, password: String, device: String) async throws -> Me {
        let url = try Self.serverURL(server)
        let token = try await APIClient.signIn(baseURL: url, SignInRequest(email: email, password: password, device: device))
        return try await signIn(server: url.absoluteString, token: token)
    }

    // Checks the token against the server before keeping it.
    func signIn(server: String, token: String) async throws -> Me {
        let url = try Self.serverURL(server)
        let candidate = APIClient(baseURL: url, token: token.trimmingCharacters(in: .whitespacesAndNewlines))
        let me = try await candidate.me()
        guard Keychain.save(candidate.token, account: Self.tokenAccount) else {
            throw APIError.refused("The token is right, but this phone would not store it in the Keychain.")
        }
        UserDefaults.standard.set(url.absoluteString, forKey: Self.serverKey)
        client = candidate
        return me
    }

    // "clementine.example.com" means https://clementine.example.com; a trailing
    // slash is dropped.
    private static func serverURL(_ typed: String) throws -> URL {
        var text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasSuffix("/") { text.removeLast() }
        if !text.contains("://") { text = "https://" + text }
        guard let url = URL(string: text), url.scheme == "https" || url.scheme == "http", url.host() != nil else {
            throw APIError.refused("That is not a web address.")
        }
        return url
    }

    func signOut() {
        Keychain.delete(account: Self.tokenAccount)
        client = nil
    }
}
