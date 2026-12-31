import Testing

@testable import RoundtableMac

@Suite struct DiffTests {
    private let patch = """
        diff --git a/src/a.ts b/src/a.ts
        index 1..2 100644
        --- a/src/a.ts
        +++ b/src/a.ts
        @@ -1,4 +1,5 @@
         keep
        --- old comment
        -second
        +first
        +<img>
        +third
         end
        diff --git a/b.md b/b.md
        new file mode 100644
        --- /dev/null
        +++ b/b.md
        @@ -0,0 +1 @@
        +hello
        \\ No newline at end of file

        """

    @Test func filesAndNumbers() {
        let files = DiffParser.parse(patch)
        #expect(files.first?.copyText.contains("\n keep\n--- old comment\n-second\n+first\n") == true)
        #expect(files.map(\.path) == ["src/a.ts", "b.md"])
        #expect(files.map(\.added) == [3, 1] && files.map(\.removed) == [2, 0])
        // A removed `-- comment` looks like a file header.
        #expect(files[0].lines[2] == DiffLine(kind: .removed, text: "-- old comment", oldNumber: 2))
        #expect(files[0].lines.last == DiffLine(kind: .context, text: "end", oldNumber: 4, newNumber: 5))
        #expect(files[1].lines.map(\.kind) == [.meta, .hunk, .added, .meta])
    }

    @Test func splitPairsChanges() {
        let rows = DiffParser.split(DiffParser.parse(patch)[0].lines)
        #expect(rows.count == 6)
        let numbers = rows.compactMap { row -> [Int?]? in
            guard case .pair(let left, let right) = row else { return nil }
            return [left?.oldNumber, right?.newNumber]
        }
        #expect(numbers == [[1, 1], [2, 2], [3, 3], [nil, 4], [4, 5]])
    }

    @Test func windowsLineEndings() {
        let files = DiffParser.parse("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\r\n+b\r\n")
        #expect(files.count == 1)
        #expect(files[0].lines.dropFirst().map(\.text) == ["a", "b"])
    }

    @Test func emptyPatch() { #expect(DiffParser.parse("").isEmpty) }
}

@Suite struct TaskGraphTests {
    @Test func layersFollowDependencies() {
        let tasks = [
            Fixtures.task("docs", after: ["pause"]), Fixtures.task("quota"), Fixtures.task("state"),
            Fixtures.task("pause", after: ["quota", "state"]), Fixtures.task("ship", after: ["docs", "quota"]),
        ]
        #expect(TaskGraphLayout.layers(of: tasks) == ["quota": 0, "state": 0, "pause": 1, "docs": 2, "ship": 3])
        let layout = TaskGraphLayout(tasks)
        #expect(layout.edges.count == 5)
        #expect(layout.edges.allSatisfy { $0.start.x < $0.end.x })
        for (index, node) in layout.nodes.enumerated() {
            #expect(layout.nodes[(index + 1)...].allSatisfy { !$0.frame.intersects(node.frame) })
            #expect(node.frame.maxX <= layout.size.width && node.frame.maxY <= layout.size.height)
        }
    }

    @Test func badDataStillLaysOut() {
        #expect(TaskGraphLayout([]).size == .zero)
        let cycle = [Fixtures.task("a", after: ["b"]), Fixtures.task("b", after: ["a"]), Fixtures.task("c", after: ["?"])]
        #expect(TaskGraphLayout(cycle).nodes.count == 3)
    }
}
