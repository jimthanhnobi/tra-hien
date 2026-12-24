namespace TeaPremium.Infrastructure.Content;

/// <summary>
/// Pairwise trigram similarity with the same result as PostgreSQL <c>pg_trgm</c> <c>similarity()</c>
/// (shared / (first + second - shared), single precision), computed from trigram sets extracted once per text.
/// </summary>
internal static class DescriptionSimilarity
{
    internal readonly record struct Pair(Guid FirstId, Guid SecondId, float Score);

    internal static IReadOnlyList<Pair> FindPairs(
        IReadOnlyList<(Guid Id, string[] Trigrams)> documents,
        double threshold,
        CancellationToken ct)
    {
        var trigramIds = new Dictionary<string, int>(StringComparer.Ordinal);
        var sets = documents
            .Select(document => (
                document.Id,
                Trigrams: document.Trigrams
                    .Select(trigram =>
                    {
                        if (!trigramIds.TryGetValue(trigram, out var id))
                        {
                            id = trigramIds.Count;
                            trigramIds.Add(trigram, id);
                        }

                        return id;
                    })
                    .Distinct()
                    .Order()
                    .ToArray()))
            .OrderBy(document => document.Trigrams.Length)
            .ToArray();

        var pairs = new List<Pair>();
        for (var i = 0; i < sets.Length; i++)
        {
            ct.ThrowIfCancellationRequested();
            var shorter = sets[i].Trigrams;
            if (shorter.Length == 0)
            {
                continue;
            }

            for (var j = i + 1; j < sets.Length; j++)
            {
                var longer = sets[j].Trigrams;
                // The score can never exceed shorter/longer, and sets are sorted by size.
                if ((float)shorter.Length / longer.Length <= threshold)
                {
                    break;
                }

                var shared = CountShared(shorter, longer);
                var score = (float)shared / (shorter.Length + longer.Length - shared);
                if (score > threshold)
                {
                    var ordered = sets[i].Id.CompareTo(sets[j].Id) < 0;
                    pairs.Add(new Pair(
                        ordered ? sets[i].Id : sets[j].Id,
                        ordered ? sets[j].Id : sets[i].Id,
                        score));
                }
            }
        }

        return pairs;
    }

    private static int CountShared(int[] first, int[] second)
    {
        var shared = 0;
        var i = 0;
        var j = 0;
        while (i < first.Length && j < second.Length)
        {
            if (first[i] == second[j])
            {
                shared++;
                i++;
                j++;
            }
            else if (first[i] < second[j])
            {
                i++;
            }
            else
            {
                j++;
            }
        }

        return shared;
    }
}
