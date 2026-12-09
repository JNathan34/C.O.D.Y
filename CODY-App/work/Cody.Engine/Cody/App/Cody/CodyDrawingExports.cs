using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HeyClicky.Drawing;

namespace HeyClicky.App.Cody;

internal static class CodyDrawingExports
{
    internal static object Stage(AppHost host, string token)
    {
        if (!Guid.TryParseExact(token, "N", out var id))
            throw new ArgumentException("Invalid drawing export.");

        string directory = Path.Combine(Path.GetTempPath(), $"cody-drawing-export-{id:N}");
        if (!Directory.Exists(directory) || (File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidOperationException("The drawing export folder is unavailable.");

        var drawings = new List<ScreenDrawingCanvas.DrawingExport>();
        foreach (var canvas in host.Real.DrawingCanvases)
        {
            var staged = canvas.StageDrawingExports(directory, drawings.Count, CodyDrawingControls.HasVisibleDrawing(canvas));
            if (staged == null) throw new InvalidOperationException("A drawing could not be prepared for export.");
            drawings.AddRange(staged);
        }
        return new { drawings = drawings.Select(drawing => new { title = drawing.Title, isWindow = drawing.IsWindow }).ToArray() };
    }
}
