using System;
using System.Collections.Generic;
using System.Linq;

namespace HeyClicky.App.Cody;

internal static class CodyWakePhrases
{
    internal const int PhrasePaths = 8;
    internal static string Build(IEnumerable<string> enabled)
    {
        var words = enabled.Select(word => word.Trim().ToLowerInvariant()).ToHashSet();
        var lines = new List<string>();
        if (words.Contains("hey cody"))
        {
            lines.Add("▁HE Y ▁CO D Y @HEY_CODY");
        }
        if (words.Contains("ok cody")) lines.Add("▁O K ▁CO D Y @OK_CODY");
        if (words.Contains("okay cody"))
        {
            lines.Add("▁OKAY ▁CO D Y @OKAY_CODY");
        }
        return lines.Count == 0 ? "" : string.Join('\n', lines) + "\n";
    }
}
