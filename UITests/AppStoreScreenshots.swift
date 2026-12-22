import XCTest

final class AppStoreScreenshots: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait

        app = XCUIApplication()
        app.launchEnvironment["ANDEN_UI_TEST_LOCATION"] = "-34.6037|-58.3816|Obelisco, CABA"
        app.launchArguments += [
            "-AppleLanguages", "(es)",
            "-AppleLocale", "es_AR"
        ]
        app.launch()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 20))
    }

    func testCaptureStoreScreenshots() throws {
        let webView = app.webViews.firstMatch
        XCTAssertTrue(webView.waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["Cerca tuyo"].waitForExistence(timeout: 20))
        let locationContext = app.staticTexts.matching(
            NSPredicate(format: "label == %@ OR label CONTAINS[c] %@", "Ubicación aproximada", "Obelisco")
        ).firstMatch
        XCTAssertTrue(locationContext.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Actualización automática"].exists)
        // El icono de estrella es un botón HTML sin texto. En WebKit no expone
        // el aria-label; este punto corresponde a la estrella de la primera tarjeta.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.58)).tap()
        wait(seconds: 1)
        capture("01-cerca-arribos-favorito")

        openSection("Favoritos")
        XCTAssertFalse(app.staticTexts["Sin favoritos"].exists)
        capture("02-favoritos")

        openSection("Mapa")
        wait(seconds: 5)
        let useAlternativeMap = app.buttons["Usar mapa alternativo"].firstMatch
        if useAlternativeMap.exists {
            useAlternativeMap.tap()
            wait(seconds: 4)
        }
        XCTAssertTrue(app.staticTexts["OpenStreetMap"].firstMatch.waitForExistence(timeout: 8))
        capture("03-mapa")

        openSection("Promos")
        XCTAssertTrue(app.staticTexts["Descuentos en transporte"].waitForExistence(timeout: 10))
        capture("04-promos")

        openSection("Cerca")

        let routeButton = app.buttons["Cómo llegar"].firstMatch
        XCTAssertTrue(routeButton.waitForExistence(timeout: 10))
        routeButton.tap()
        let destination = app.searchFields["Destino"]
        XCTAssertTrue(destination.waitForExistence(timeout: 10))
        destination.tap()
        destination.typeText("Constitución")
        let station = app.otherElements.matching(
            NSPredicate(format: "label BEGINSWITH[c] %@", "Constitucion Estación")
        ).firstMatch
        XCTAssertTrue(station.waitForExistence(timeout: 15))
        station.tap()
        let calculate = app.buttons["Calcular recorrido"]
        XCTAssertTrue(calculate.waitForExistence(timeout: 8))
        XCTAssertTrue(calculate.isEnabled)
        calculate.tap()

        let routeResult = app.staticTexts.matching(
            NSPredicate(format: "label CONTAINS[c] %@", "Mejor opción")
        ).firstMatch
        XCTAssertTrue(routeResult.waitForExistence(timeout: 24))
        let appleMaps = app.links["Abrir en Apple Maps"].firstMatch
        XCTAssertTrue(appleMaps.waitForExistence(timeout: 10))
        capture("05-recorrido-apple-maps")

        appleMaps.tap()
        let maps = XCUIApplication(bundleIdentifier: "com.apple.Maps")
        XCTAssertTrue(maps.wait(for: .runningForeground, timeout: 12))
    }

    func testBusLineSmoke() throws {
        XCTAssertTrue(app.staticTexts["Cerca tuyo"].waitForExistence(timeout: 25))
        XCTAssertTrue(app.staticTexts.matching(
            NSPredicate(format: "label CONTAINS[c] %@", "Obelisco")
        ).firstMatch.waitForExistence(timeout: 10))
        capture("bus-smoke-00-cerca-obelisco")
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = "bus-smoke-accesibilidad-inicial"
        hierarchy.lifetime = .keepAlways
        add(hierarchy)

        // A fresh installation includes every mode. Filter directly to the bus line.
        let quickFilter = app.searchFields["Filtrar tarjetas cercanas"].firstMatch
        XCTAssertTrue(quickFilter.waitForExistence(timeout: 10))
        quickFilter.tap()
        quickFilter.typeText("29\n")

        let line = busLineButton("29")
        XCTAssertTrue(line.waitForExistence(timeout: 25), "No apareció la línea 29 en Obelisco")
        line.tap()
        let close = app.buttons["Cerrar línea 29"].firstMatch
        XCTAssertTrue(close.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Elegí un sentido"].waitForExistence(timeout: 10),
                      "La app debe cargar la nueva cabecera publicada")
        XCTAssertTrue(close.isHittable, "El cierre debe poder tocarse dentro de WKWebView")
        capture("bus-smoke-01-linea-29-abierta")
        close.tap()
        let closed = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: close)
        wait(for: [closed], timeout: 10)
        XCTAssertTrue(line.waitForExistence(timeout: 10))
        line.tap()
        XCTAssertTrue(close.waitForExistence(timeout: 10))

        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(close.waitForExistence(timeout: 10), "Volver a la app debe conservar la línea abierta")
        capture("bus-smoke-02-linea-29-foreground")

        // WebKit exposes aria-pressed HTML buttons as XCTest switches.
        let favorite = app.switches.matching(NSPredicate(
            format: "label BEGINSWITH %@", "Agregar este sentido a favoritos:"
        )).firstMatch
        if favorite.waitForExistence(timeout: 5) && favorite.isHittable {
            let savedLabel = favorite.label.replacingOccurrences(
                of: "Agregar este sentido a favoritos:", with: "Quitar este sentido de favoritos:"
            )
            favorite.tap()
            XCTAssertTrue(app.switches[savedLabel].firstMatch.waitForExistence(timeout: 10))
            app.terminate()
            app.launch()
            XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 20))
            XCTAssertTrue(app.switches[savedLabel].firstMatch.waitForExistence(timeout: 25),
                          "El favorito debe permanecer después de relanzar la aplicación")
            capture("bus-smoke-03-favorito-persistido")
        } else {
            let note = XCTAttachment(string: "Favoritos: botón sin nombre accesible disponible; flujo de línea validado.")
            note.name = "bus-smoke-favoritos-no-ejercitados"
            note.lifetime = .keepAlways
            add(note)
        }
    }

    private func busLineButton(_ number: String) -> XCUIElement {
        let names = ["Línea \(number). Ver ramales y sentidos", number] as NSArray
        return app.buttons.matching(NSPredicate(format: "label IN %@ OR identifier IN %@", names, names)).firstMatch
    }

    private func openSection(_ label: String) {
        let button = app.buttons[label].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 10), "No apareció la sección \(label)")
        button.tap()
        wait(seconds: 1)
    }

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func wait(seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }
}
