import AppKit
import CoreGraphics
import Foundation

// Generates a 1024x1024 Apple HIG-compliant macOS squircle App Icon PNG
// (824x824 centered body, ~10% transparent safe margin, 22.37% continuous squircle mask,
// subtle cool-silver inner rim highlight, and soft bottom drop shadow)
// plus a crisp 64x64 transparent web favicon PNG.

guard CommandLine.arguments.count >= 3 else {
    fputs("Usage: swift scripts/generate-orbis-icon.swift <input-image> <output-1024-png> [output-favicon-png]\n", stderr)
    exit(1)
}

let inputPath = CommandLine.arguments[1]
let outputIconPath = CommandLine.arguments[2]
let outputFaviconPath: String? = CommandLine.arguments.count >= 4 ? CommandLine.arguments[3] : nil

guard let sourceImage = NSImage(contentsOfFile: inputPath),
      let sourceCgImage = sourceImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Error: Unable to load source image at \(inputPath)\n", stderr)
    exit(1)
}

/// Builds a smooth Apple-style continuous squircle (superellipse n ≈ 4.8) CGPath inside `rect`.
func makeSquirclePath(in rect: CGRect, samplesPerQuadrant: Int = 64) -> CGPath {
    let path = CGMutablePath()
    let cx = rect.midX
    let cy = rect.midY
    let rx = rect.width / 2.0
    let ry = rect.height / 2.0
    // Exponent n = 4.8 closely matches Apple's macOS continuous squircle (~22.37% corner feel)
    let n: Double = 4.8
    let invExp = 2.0 / n
    let totalSteps = samplesPerQuadrant * 4

    for i in 0...totalSteps {
        let theta = (Double(i) / Double(totalSteps)) * 2.0 * Double.pi
        let cosT = cos(theta)
        let sinT = sin(theta)
        let x = cx + CGFloat((cosT >= 0 ? 1.0 : -1.0) * pow(abs(cosT), invExp)) * rx
        let y = cy + CGFloat((sinT >= 0 ? 1.0 : -1.0) * pow(abs(sinT), invExp)) * ry
        if i == 0 {
            path.move(to: CGPoint(x: x, y: y))
        } else {
            path.addLine(to: CGPoint(x: x, y: y))
        }
    }
    path.closeSubpath()
    return path
}

func renderIcon(canvasPx: Int, includeShadow: Bool, bodyRatio: CGFloat) -> CGImage? {
    let width = canvasPx
    let height = canvasPx
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)

    guard let ctx = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: colorSpace,
        bitmapInfo: bitmapInfo.rawValue
    ) else {
        return nil
    }

    ctx.interpolationQuality = .high
    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)
    ctx.clear(CGRect(x: 0, y: 0, width: width, height: height))

    let canvasSize = CGFloat(canvasPx)
    let bodySize = round(canvasSize * bodyRatio)
    let inset = (canvasSize - bodySize) / 2.0
    let bodyRect = CGRect(x: inset, y: inset, width: bodySize, height: bodySize)
    let squirclePath = makeSquirclePath(in: bodyRect)

    // 1. Soft bottom drop shadow for Dock depth on both light and dark wallpapers
    if includeShadow {
        ctx.saveGState()
        let shadowBlur = canvasSize * 0.024
        let shadowOffsetY = -canvasSize * 0.012
        ctx.setShadow(
            offset: CGSize(width: 0, height: shadowOffsetY),
            blur: shadowBlur,
            color: CGColor(colorSpace: colorSpace, components: [0.0, 0.0, 0.0, 0.42])!
        )
        ctx.addPath(squirclePath)
        ctx.setFillColor(CGColor(colorSpace: colorSpace, components: [0.04, 0.06, 0.10, 1.0])!)
        ctx.fillPath()
        ctx.restoreGState()
    }

    // 2. Clipped artwork inside the continuous squircle mask.
    // Slightly overscale the source draw rect by ~2.4% so white JPEG anti-aliased corners
    // fall cleanly outside the squircle mask while preserving the entire metallic bezel.
    ctx.saveGState()
    ctx.addPath(squirclePath)
    ctx.clip()

    let bleed = bodySize * 0.012
    let drawRect = bodyRect.insetBy(dx: -bleed, dy: -bleed)
    ctx.draw(sourceCgImage, in: drawRect)
    ctx.restoreGState()

    // 3. Subtle cool-silver inner rim highlight for crisp separation on dark/light Docks
    ctx.saveGState()
    let strokeWidth = max(1.0, canvasSize * 0.0022)
    let innerRect = bodyRect.insetBy(dx: strokeWidth * 0.5, dy: strokeWidth * 0.5)
    let innerPath = makeSquirclePath(in: innerRect)
    ctx.addPath(innerPath)
    ctx.setLineWidth(strokeWidth)
    ctx.setStrokeColor(CGColor(colorSpace: colorSpace, components: [0.85, 0.90, 0.96, 0.32])!)
    ctx.strokePath()
    ctx.restoreGState()

    return ctx.makeImage()
}

func savePng(_ image: CGImage, to path: String) -> Bool {
    let rep = NSBitmapImageRep(cgImage: image)
    guard let data = rep.representation(using: .png, properties: [:]) else {
        return false
    }
    let url = URL(fileURLWithPath: path)
    do {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try data.write(to: url)
        return true
    } catch {
        fputs("Error writing PNG to \(path): \(error)\n", stderr)
        return false
    }
}

// macOS App Icon: 1024x1024 canvas with 824x824 body (824 / 1024 = 0.8046875, ~10% safe margin)
guard let macIcon = renderIcon(canvasPx: 1024, includeShadow: true, bodyRatio: 824.0 / 1024.0) else {
    fputs("Error: Failed to render 1024x1024 macOS icon.\n", stderr)
    exit(1)
}
guard savePng(macIcon, to: outputIconPath) else {
    exit(1)
}
print("[generate-orbis-icon] Generated 1024x1024 macOS HIG icon: \(outputIconPath)")

// Optional crisp web favicon (64x64 with minimal margin for browser tabs)
if let faviconPath = outputFaviconPath {
    guard let favicon = renderIcon(canvasPx: 64, includeShadow: false, bodyRatio: 0.94) else {
        fputs("Error: Failed to render 64x64 web favicon.\n", stderr)
        exit(1)
    }
    guard savePng(favicon, to: faviconPath) else {
        exit(1)
    }
    print("[generate-orbis-icon] Generated 64x64 web favicon: \(faviconPath)")
}
