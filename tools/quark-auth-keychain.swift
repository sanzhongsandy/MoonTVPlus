import Foundation
import Security

// Only this app's generic-password item. No secrets in command-line arguments.
let service = "com.4u2x.auth.local"
let account = "upstash-config-v1"
let base: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account
]
func fail(_ status: OSStatus) -> Never {
    if status == errSecItemNotFound { exit(4) }
    exit(1)
}
guard CommandLine.arguments.count == 2 else { exit(2) }
switch CommandLine.arguments[1] {
case "get":
    var query = base
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    guard status == errSecSuccess else { fail(status) }
    guard let data = value as? Data, data.count <= 32768 else { exit(1) }
    FileHandle.standardOutput.write(data)
case "put":
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard data.count > 0 && data.count <= 32768,
          let object = try? JSONSerialization.jsonObject(with: data),
          let config = object as? [String: String],
          Set(config.keys) == Set(["url","token","key"]),
          config.values.allSatisfy({ !$0.isEmpty }) else { exit(2) }
    let changes = [kSecValueData as String: data]
    let status = SecItemUpdate(base as CFDictionary, changes as CFDictionary)
    if status == errSecItemNotFound {
        var item = base
        item[kSecValueData as String] = data
        let added = SecItemAdd(item as CFDictionary, nil)
        guard added == errSecSuccess else { fail(added) }
    } else if status != errSecSuccess { fail(status) }
case "delete":
    let status = SecItemDelete(base as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { fail(status) }
default: exit(2)
}
