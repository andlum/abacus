import SwiftUI

// Signs in with the email and password used on the web. A device token made
// under Settings → Devices still works, for a server without accounts in
// the app or for App Review.
struct SignInView: View {
    @Environment(Session.self) private var session
    @State private var server = Session.defaultServer
    @State private var email = ""
    @State private var password = ""
    @State private var token = ""
    @State private var useToken = false
    @State private var error: String?
    @State private var working = false

    var body: some View {
        NavigationStack {
            CardForm {
                Image("Mark")
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                if useToken {
                    Section {
                        SecureField("abk_…", text: $token)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } footer: {
                        Text("Make a token on the web app under Settings → Devices. It is shown once; paste it here.")
                    }
                } else {
                    Section {
                        TextField("Email", text: $email)
                            .keyboardType(.emailAddress)
                            .textContentType(.username)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        SecureField("Password", text: $password)
                            .textContentType(.password)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } footer: {
                        Text("The email and password you use on the web.")
                    }
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }
                Button(working ? "Signing in…" : "Sign in") {
                    Task { await signIn() }
                }
                .disabled(working || !ready)
                Section {
                    // Verbatim: as a plain literal SwiftUI reads the placeholder as
                    // Markdown and shows the address as a blue link.
                    TextField("Server", text: $server, prompt: Text(verbatim: "https://clementine.example.com"))
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Server")
                } footer: {
                    Text("Change this only if you run your own Clementine server.")
                }
                Button(useToken ? "Use email and password instead" : "Use a device token instead") {
                    useToken.toggle()
                    error = nil
                }
                .font(.footnote)
            }
            .navigationTitle("Clementine")
        }
    }

    private var ready: Bool {
        guard !server.isEmpty else { return false }
        return useToken ? !token.isEmpty : !email.isEmpty && !password.isEmpty
    }

    private func signIn() async {
        working = true
        error = nil
        defer { working = false }
        do {
            if useToken {
                _ = try await session.signIn(server: server, token: token)
            } else {
                _ = try await session.signIn(server: server, email: email, password: password, device: UIDevice.current.model)
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
