import Capacitor
import CoreLocation
import Foundation
import UIKit

/// Records a walk's GPS to a file on the phone. The web page may be asleep while
/// the phone is locked, so it reads the file when it wakes (src/native.js).
/// One line a fix: time in ms, lat, lng, accuracy, speed, heading (-1 when unknown).
@objc(WalkRecorderPlugin)
public class WalkRecorderPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "WalkRecorderPlugin"
    public let jsName = "WalkRecorder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "position", returnType: CAPPluginReturnPromise)
    ]

    private static let pageSize = 2000
    private static let longestWalk: TimeInterval = 14 * 3600

    private var manager: CLLocationManager?
    private let finder = PositionFinder()
    private var waiting: [CAPPluginCall] = []
    private var recording = false
    private var startedAt = Date()
    private var lastKept = Date.distantPast

    private var file: URL {
        var dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        return dir.appendingPathComponent("walk-fixes.csv")
    }

    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let manager = self.manager ?? CLLocationManager()
            self.manager = manager
            manager.delegate = self
            self.waiting.append(call)
            switch manager.authorizationStatus {
            case .notDetermined: manager.requestWhenInUseAuthorization()
            default: self.settle(manager)
            }
        }
    }

    /// The person has answered, now or earlier: start, or say no.
    private func settle(_ manager: CLLocationManager) {
        guard !waiting.isEmpty else { return }
        let calls = waiting
        waiting = []
        guard [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus) else {
            calls.forEach { $0.reject("Location is not allowed", "DENIED") }
            return
        }
        if !recording {
            recording = true
            startedAt = Date()
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.distanceFilter = kCLDistanceFilterNone
            manager.activityType = .fitness
            manager.pausesLocationUpdatesAutomatically = false
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
            manager.startUpdatingLocation()
        }
        calls.forEach { $0.resolve(["off": false]) }
    }

    private func end() {
        recording = false
        manager?.stopUpdatingLocation()
        manager?.allowsBackgroundLocationUpdates = false
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.end()
            try? FileManager.default.removeItem(at: self.file)
            call.resolve()
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        let since = call.getDouble("since") ?? 0
        DispatchQueue.main.async {
            let text = (try? String(contentsOf: self.file, encoding: .utf8)) ?? ""
            var fixes: [[Double]] = []
            var more = false
            for line in text.split(separator: "\n") {
                let row = line.split(separator: ",").compactMap { Double($0) }
                guard row.count == 6, row[0] > since else { continue }
                if fixes.count == Self.pageSize { more = true; break }
                fixes.append(row)
            }
            call.resolve(["fixes": fixes, "more": more])
        }
    }

    /// Where the phone is now, once. The page's own way of asking brings up a second question every time the app opens.
    @objc func position(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.finder.find(call) }
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus != .notDetermined { settle(manager) }
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        CAPLog.print("WalkRecorder:", error.localizedDescription)
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard recording else { return }
        var lines = ""
        for at in locations where at.horizontalAccuracy >= 0 && at.timestamp > startedAt && at.timestamp.timeIntervalSince(lastKept) >= 2 {
            lastKept = at.timestamp
            let row: [Double] = [(at.timestamp.timeIntervalSince1970 * 1000).rounded(), at.coordinate.latitude, at.coordinate.longitude, at.horizontalAccuracy, at.speed, at.course]
            lines += row.map { String($0) }.joined(separator: ",") + "\n"
        }
        if !lines.isEmpty {
            append(lines)
            if UIApplication.shared.applicationState == .active { notifyListeners("fix", data: [:]) }
        }
        // Forgotten overnight: do not flatten the battery.
        if Date().timeIntervalSince(startedAt) > Self.longestWalk { end() }
    }

    private func append(_ lines: String) {
        let data = Data(lines.utf8)
        if let handle = try? FileHandle(forWritingTo: file) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: data)
        } else {
            // Readable while the phone is locked, or a locked phone would record nothing.
            try? data.write(to: file, options: [.completeFileProtectionUntilFirstUserAuthentication])
        }
    }
}

final class PositionFinder: NSObject, CLLocationManagerDelegate {
    private var manager: CLLocationManager?
    private var waiting: [CAPPluginCall] = []

    func find(_ call: CAPPluginCall) {
        waiting.append(call)
        let manager = self.manager ?? CLLocationManager()
        self.manager = manager
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() } else { ask(manager) }
    }

    private func ask(_ manager: CLLocationManager) {
        guard !waiting.isEmpty else { return }
        guard [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus) else {
            answer { $0.reject("Location is not allowed", "DENIED") }
            return
        }
        manager.requestLocation()
    }

    private func answer(_ reply: (CAPPluginCall) -> Void) {
        let calls = waiting
        waiting = []
        calls.forEach(reply)
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus != .notDetermined { ask(manager) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        answer { $0.reject(error.localizedDescription, "UNAVAILABLE") }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let at = locations.last else { return }
        let fix: [Double] = [(at.timestamp.timeIntervalSince1970 * 1000).rounded(), at.coordinate.latitude, at.coordinate.longitude, at.horizontalAccuracy, at.speed, at.course]
        answer { $0.resolve(["fix": fix]) }
    }
}
