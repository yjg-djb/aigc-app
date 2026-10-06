"""Archive only the completed, verified never-started-worker return.

Reuse byte-preserving archive mechanics. A read-only virtual view lets the same
recovery verifier observe records during interrupted renames. No recovery run,
service operation, installation or source/clock change occurs in this archive.
"""


def archive_class(A):
    class ArchiveUnstarted(A.ArchiveReturned):
        names = A.NAMES + tuple('purchase-'+n+'.json' for n in (
            'backup-complete', 'plan', 'worker-create', 'worker-binding',
            'unstarted-return-intent', 'unstarted-return-worker-removed'))
        archive_name = 'returned-unstarted-20261006-v1'

        def __init__(self, inputs, recovery_factory, source_directory, report):
            owner = self
            def observed_factory(observed, directory, emit):
                class ViewRecovery(recovery_factory):
                    def exists(self, name):
                        filename = 'purchase-'+name+'.json'
                        if filename in owner.names:
                            owner.location(filename)  # Exactly one original or archived file.
                            return True
                        return super().exists(name)
                return ViewRecovery(observed, directory, emit)
            super().__init__(inputs, observed_factory, source_directory, report)

    return ArchiveUnstarted
