import SwiftUI

// Detalle honesto de los límites de la app. Sin vueltas, sin promesas falsas.
struct AboutView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                sectionBlock(
                    title: "Cómo funciona",
                    items: [
                        "Andén consulta fuentes de transporte mediante un servidor seguro.",
                        "Las búsquedas cercanas envían coordenadas de paradas públicas, no tu ubicación.",
                        "Andén no manda notificaciones push en tiempo real.",
                        "Los avisos de demora son de mejor esfuerzo.",
                        "iOS decide cuándo revisa en segundo plano. No hay horario fijo.",
                        "Una demora puede tardar en avisarse. A veces no se avisa.",
                        "El widget y el countdown en pantalla se actualizan cuando abrís la app.",
                        "El presupuesto de actualización en background lo fija iOS, no Andén."
                    ]
                )

                sectionBlock(
                    title: "Cobertura",
                    items: [
                        "La cobertura depende de cada fuente y del horario consultado.",
                        "Andén diferencia arribos predictivos y datos programados.",
                        "Un servicio puede aparecer temporalmente sin arribos."
                    ]
                )

                sectionBlock(
                    title: "Datos",
                    items: [
                        "Las fuentes incluyen Trenes Argentinos, Transporte BA y EcoBici.",
                        "Los favoritos, ajustes y ubicaciones manuales permanecen en tu dispositivo.",
                        "Andén no utiliza publicidad ni seguimiento entre aplicaciones.",
                        "Andén es una app no oficial. No tiene relación con SOFSE ni con el Estado."
                    ]
                )

                sourceLicenses

                Link(destination: URL(string: "https://anden.app/privacy.html")!) {
                    Label("Privacidad y seguridad", systemImage: "hand.raised.fill")
                        .font(.anden(15, weight: .semibold))
                }
            }
            .padding(20)
        }
        .background(Palette.background)
        .navigationTitle("Acerca de Andén")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var sourceLicenses: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Fuentes y licencias")
                .font(.anden(20, weight: .bold))
                .foregroundStyle(Palette.textPrimary)

            Text("Andén adapta, valida y presenta datos oficiales.")
                .font(.anden(15))
                .foregroundStyle(Palette.textSecondary)

            sourceLink(
                title: "SOFSE · Trenes Argentinos",
                url: "https://www.argentina.gob.ar/transporte/trenes-argentinos/terminos-y-condiciones"
            )
            sourceLink(
                title: "Licencia CC BY 4.0",
                url: "https://creativecommons.org/licenses/by/4.0/"
            )
            sourceLink(
                title: "GCBA · Transporte BA y EcoBici",
                url: "https://data.buenosaires.gob.ar/es/dataset/api-transporte-publico"
            )
            sourceLink(
                title: "Licencia CC BY 2.5 Argentina",
                url: "https://creativecommons.org/licenses/by/2.5/ar/"
            )

            Text("Los formatos, filtros y textos fueron modificados por Andén.")
                .font(.anden(13))
                .foregroundStyle(Palette.textSecondary)
        }
        .andenCard()
    }

    private func sourceLink(title: String, url: String) -> some View {
        Link(destination: URL(string: url)!) {
            HStack(spacing: 8) {
                Image(systemName: "link")
                Text(title)
                    .multilineTextAlignment(.leading)
                Spacer()
                Image(systemName: "arrow.up.right")
            }
            .font(.anden(14, weight: .semibold))
            .foregroundStyle(Palette.brand)
        }
    }

    @ViewBuilder
    private func sectionBlock(title: String, items: [String]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.anden(20, weight: .bold))
                .foregroundStyle(Palette.textPrimary)

            VStack(alignment: .leading, spacing: 10) {
                ForEach(items, id: \.self) { item in
                    HStack(alignment: .top, spacing: 10) {
                        Circle()
                            .fill(Palette.brand)
                            .frame(width: 6, height: 6)
                            .padding(.top, 7)
                        Text(item)
                            .font(.anden(15))
                            .foregroundStyle(Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .andenCard()
    }
}
